const SERVICE: &str = "br.com.motoos.desktop";

// Secrets (device token, offline credential hash) live in the OS credential store, never in SQLite or localStorage.
#[tauri::command]
fn secret_set(key: String, value: String) -> Result<(), String> {
    keyring::Entry::new(SERVICE, &key)
        .and_then(|e| e.set_password(&value))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn secret_get(key: String) -> Result<Option<String>, String> {
    match keyring::Entry::new(SERVICE, &key).and_then(|e| e.get_password()) {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn secret_delete(key: String) -> Result<(), String> {
    match keyring::Entry::new(SERVICE, &key).and_then(|e| e.delete_credential()) {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[derive(serde::Deserialize)]
pub struct TxStatement {
    sql: String,
    params: Vec<serde_json::Value>,
}

// Real transaction on ONE pooled connection. The plugin's execute() runs each call on any pool
// connection, so BEGIN/COMMIT batches could poison a connection when a statement fails mid-way.
#[tauri::command]
async fn sql_transaction(
    db_instances: tauri::State<'_, tauri_plugin_sql::DbInstances>,
    db: String,
    statements: Vec<TxStatement>,
) -> Result<(), String> {
    let instances = db_instances.0.read().await;
    let pool = match instances.get(&db) {
        Some(tauri_plugin_sql::DbPool::Sqlite(pool)) => pool,
        _ => return Err(format!("database not loaded: {db}")),
    };
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    for statement in &statements {
        let mut query = sqlx::query(&statement.sql);
        for value in &statement.params {
            query = if value.is_null() {
                query.bind(None::<String>)
            } else if let Some(s) = value.as_str() {
                query.bind(s.to_owned())
            } else if let Some(i) = value.as_i64() {
                query.bind(i)
            } else if let Some(f) = value.as_f64() {
                query.bind(f)
            } else if let Some(b) = value.as_bool() {
                query.bind(b)
            } else {
                query.bind(value.to_string())
            };
        }
        query.execute(&mut *tx).await.map_err(|e| e.to_string())?;
    }
    tx.commit().await.map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![secret_set, secret_get, secret_delete, sql_transaction])
        .run(tauri::generate_context!())
        .expect("error while running Caio Motos desktop");
}

#[cfg(test)]
mod tests {
    use sqlx::{sqlite::SqlitePoolOptions, Row};

    // packages/database-local relies on one execute() carrying BEGIN; ...; COMMIT with positional
    // params consumed in order across statements. This pins that sqlx behaviour.
    #[tokio::test]
    async fn multi_statement_execute_binds_params_in_order_and_is_atomic() {
        let pool = SqlitePoolOptions::new().max_connections(1).connect("sqlite::memory:").await.unwrap();
        sqlx::query("CREATE TABLE a (id TEXT PRIMARY KEY); CREATE TABLE b (id TEXT PRIMARY KEY, a_id TEXT NOT NULL);")
            .execute(&pool).await.unwrap();

        sqlx::query("BEGIN; INSERT INTO a (id) VALUES (?); INSERT INTO b (id, a_id) VALUES (?, ?); COMMIT;")
            .bind("a1").bind("b1").bind("a1")
            .execute(&pool).await.unwrap();
        let row = sqlx::query("SELECT a_id FROM b WHERE id = 'b1'").fetch_one(&pool).await.unwrap();
        assert_eq!(row.get::<String, _>("a_id"), "a1");

        // second statement violates NOT NULL -> whole batch must roll back
        let err = sqlx::query("BEGIN; INSERT INTO a (id) VALUES (?); INSERT INTO b (id, a_id) VALUES (?, NULL); COMMIT;")
            .bind("a2").bind("b2")
            .execute(&pool).await;
        assert!(err.is_err());
        let _ = sqlx::query("ROLLBACK").execute(&pool).await;
        let n: i64 = sqlx::query("SELECT COUNT(*) AS n FROM a").fetch_one(&pool).await.unwrap().get("n");
        assert_eq!(n, 1);
    }
}
