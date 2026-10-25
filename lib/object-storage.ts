import { del, get, list, put } from "@vercel/blob";

/**
 * Armazenamento de objetos do servidor (fotos das OS e logos). Três destinos, escolhidos pelas variáveis:
 *  - Supabase Storage (SUPABASE_URL + SUPABASE_SECRET_KEY): produção no Cloud Run, bucket PRIVADO em São Paulo.
 *  - Vercel Blob (BLOB_READ_WRITE_TOKEN): produção antiga, fica até o corte para a nova stack.
 *  - nenhum: quem chama grava em disco local (dev/testes).
 * A chave do Supabase é a secreta (service role): só existe no servidor e nunca chega ao cliente; os bytes
 * saem sempre pelas nossas rotas, que validam sessão e tenant.
 */
export type ObjectBackend = "supabase" | "blob" | "disk";

export function objectBackend(): ObjectBackend {
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY) return "supabase";
  if (process.env.BLOB_READ_WRITE_TOKEN) return "blob";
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
  if (objectBackend() === "supabase") {
    const res = await fetch(supabaseObjectUrl("write", key), {
      method: "POST",
      headers: supabaseHeaders({ "content-type": contentType, "x-upsert": "true", "cache-control": "no-store" }),
      body: new Uint8Array(bytes),
    });
    if (!res.ok) throw new Error(`Falha ao gravar o arquivo no armazenamento (HTTP ${res.status}).`);
    return;
  }
  await put(key, bytes, { access: "private", contentType, addRandomSuffix: false, allowOverwrite: true });
}

/** Lê; null se não existir ou se o armazenamento não responder. */
export async function getObject(key: string): Promise<Buffer | null> {
  try {
    if (objectBackend() === "supabase") {
      const res = await fetch(supabaseObjectUrl("read", key), { headers: supabaseHeaders(), cache: "no-store" });
      if (!res.ok) return null;
      return Buffer.from(await res.arrayBuffer());
    }
    const result = await get(key, { access: "private" });
    if (!result || !result.stream) return null;
    return Buffer.from(await new Response(result.stream).arrayBuffer());
  } catch {
    return null;
  }
}

/** Apaga objetos pela chave (LGPD). Chave que não existe é ignorada. */
export async function deleteObjects(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  if (objectBackend() === "supabase") {
    keys.forEach(checkKey);
    const res = await fetch(`${supabaseBase()}/storage/v1/object/${encodeURIComponent(bucket())}`, {
      method: "DELETE",
      headers: supabaseHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ prefixes: keys }),
    });
    if (!res.ok) throw new Error(`Falha ao apagar arquivos do armazenamento (HTTP ${res.status}).`);
    return;
  }
  await del(keys);
}

/** Apaga tudo dentro de uma "pasta" (ex.: `media/<org>`). Devolve quantos objetos saíram. */
export async function deleteObjectsByPrefix(folder: string): Promise<number> {
  checkKey(folder);
  let total = 0;
  if (objectBackend() === "supabase") {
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
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: `${folder}/`, cursor, limit: 1000 });
    if (page.blobs.length > 0) await del(page.blobs.map((b) => b.url));
    total += page.blobs.length;
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return total;
}
