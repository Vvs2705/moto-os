/**
 * Armazenamento de objetos do servidor (fotos das OS e logos). Dois destinos, escolhidos pelas variáveis:
 *  - Supabase Storage (SUPABASE_URL + SUPABASE_SECRET_KEY): produção no Cloud Run, bucket PRIVADO em São Paulo.
 *  - nenhum: quem chama grava em disco local (dev/testes).
 * A chave do Supabase é a secreta (service role): só existe no servidor e nunca chega ao cliente; os bytes
 * saem sempre pelas nossas rotas, que validam sessão e tenant.
 */
export type ObjectBackend = "supabase" | "disk";

export function objectBackend(): ObjectBackend {
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY) return "supabase";
  // No Cloud Run (K_SERVICE) o disco é memória da instância: a foto "salva" sumiria no próximo restart.
  // Melhor recusar o upload do que perder o arquivo em silêncio.
  if (process.env.K_SERVICE) throw new Error("Armazenamento de arquivos não configurado no servidor (SUPABASE_URL e SUPABASE_SECRET_KEY).");
  return "disk";
}

const bucket = () => process.env.SUPABASE_STORAGE_BUCKET || "moto-os";

/**
 * URL do objeto no Storage. `key` já vem sanitizado de quem chama, mas a URL normaliza `..`: um caminho
 * adulterado no banco (logoPath) sairia do bucket. Segmento vazio, `.` ou `..` é recusado aqui.
 */
function checkKey(key: string) {
  const segments = key.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) throw new Error("Caminho de arquivo inválido.");
  return segments;
}

const supabaseBase = () => process.env.SUPABASE_URL!.replace(/\/+$/, "");

function supabaseObjectUrl(scope: "write" | "read", key: string) {
  const segments = checkKey(key);
  const base = supabaseBase();
  const encoded = segments.map(encodeURIComponent).join("/");
  const prefix = scope === "read" ? "object/authenticated" : "object";
  return `${base}/storage/v1/${prefix}/${encodeURIComponent(bucket())}/${encoded}`;
}

function supabaseHeaders(extra: Record<string, string> = {}) {
  const key = process.env.SUPABASE_SECRET_KEY!;
  return { authorization: `Bearer ${key}`, apikey: key, ...extra };
}

/** Grava (sobrescreve se já existir). Lança erro em falha: foto perdida em silêncio é pior que upload recusado. */
export async function putObject(key: string, bytes: Buffer, contentType: string): Promise<void> {
  const res = await fetch(supabaseObjectUrl("write", key), {
    method: "POST",
    headers: supabaseHeaders({ "content-type": contentType, "x-upsert": "true", "cache-control": "no-store" }),
    body: new Uint8Array(bytes),
  });
  if (!res.ok) throw new Error(`Falha ao gravar o arquivo no armazenamento (HTTP ${res.status}).`);
}

/** Lê; null se não existir ou se o armazenamento não responder. */
export async function getObject(key: string): Promise<Buffer | null> {
  try {
    const res = await fetch(supabaseObjectUrl("read", key), { headers: supabaseHeaders(), cache: "no-store" });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

/** Apaga objetos pela chave (LGPD). Chave que não existe é ignorada. */
export async function deleteObjects(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  keys.forEach(checkKey);
  const res = await fetch(`${supabaseBase()}/storage/v1/object/${encodeURIComponent(bucket())}`, {
    method: "DELETE",
    headers: supabaseHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({ prefixes: keys }),
  });
  if (!res.ok) throw new Error(`Falha ao apagar arquivos do armazenamento (HTTP ${res.status}).`);
}

/** Apaga tudo dentro de uma "pasta" (ex.: `media/<org>`). Devolve quantos objetos saíram. */
export async function deleteObjectsByPrefix(folder: string): Promise<number> {
  checkKey(folder);
  let total = 0;
  // Sempre offset 0: cada página listada é apagada antes de pedir a próxima.
  for (;;) {
    const res = await fetch(`${supabaseBase()}/storage/v1/object/list/${encodeURIComponent(bucket())}`, {
      method: "POST",
      headers: supabaseHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ prefix: folder, limit: 1000, offset: 0 }),
    });
    if (!res.ok) throw new Error(`Falha ao listar arquivos do armazenamento (HTTP ${res.status}).`);
    // Itens sem `id` são subpastas; aqui só há arquivos.
    const items = ((await res.json()) as { name: string; id: string | null }[]).filter((i) => i.id);
    if (items.length === 0) return total;
    await deleteObjects(items.map((i) => `${folder}/${i.name}`));
    total += items.length;
  }
}
