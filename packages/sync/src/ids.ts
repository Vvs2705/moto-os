/**
 * Id dos itens-filho (itens de orçamento, de OS e de venda) igual em TODOS os lugares.
 *
 * O evento de criação leva só os dados do item, não o id. Antes cada lado sorteava o seu: o PC que criou,
 * o servidor (cuid) e cada PC que recebia pelo pull. O mesmo item tinha três ids, e a carga inicial de um
 * PC novo (que traz o id do servidor) duplicava os itens das vendas e orçamentos que esse PC tinha acabado
 * de enviar — INSERT OR IGNORE não reconhece a linha com outro id.
 *
 * Agora o id é derivado do pai, que já é um UUID global vindo do dispositivo: UUID v5 (RFC 4122, SHA-1)
 * de "<id do pai>/<chave>". A chave é a posição do item no evento (orçamento: "versão:posição", venda:
 * "posição") ou, no item de OS criado da aprovação, o id do item de orçamento de origem (assim não
 * depende da ordem em que cada banco devolve os itens). Função pura e síncrona: roda igual no Node e no
 * WebView do app.
 */
const NAMESPACE = "6f1c2e0a-4b7d-5e8f-9a10-3c2b1d4e5f60";

export const quoteItemId = (quoteId: string, quoteVersion: number, index: number) => childItemId(quoteId, `${quoteVersion}:${index}`);
export const partSaleItemId = (saleId: string, index: number) => childItemId(saleId, String(index));
export const workOrderItemId = (workOrderId: string, sourceKey: string) => childItemId(workOrderId, sourceKey);

export function childItemId(parentId: string, key: string): string {
  const ns = hexToBytes(NAMESPACE.replace(/-/g, ""));
  const name = new TextEncoder().encode(`${parentId}/${key}`);
  const input = new Uint8Array(ns.length + name.length);
  input.set(ns, 0);
  input.set(name, ns.length);
  const hash = sha1(input).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50; // versão 5
  hash[8] = (hash[8] & 0x3f) | 0x80; // variante RFC 4122
  const hex = Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** SHA-1 (FIPS 180-4). Só para derivar ids — não é uso criptográfico. */
export function sha1(message: Uint8Array): Uint8Array {
  const bitLength = message.length * 8;
  const padded = new Uint8Array((((message.length + 8) >> 6) + 1) << 6);
  padded.set(message);
  padded[message.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLength / 2 ** 32));
  view.setUint32(padded.length - 4, bitLength >>> 0);

  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 80; i += 1) {
      const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16];
      w[i] = (x << 1) | (x >>> 31);
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i += 1) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      const t = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) >>> 0;
      e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = t;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
  }
  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  [h0, h1, h2, h3, h4].forEach((h, i) => outView.setUint32(i * 4, h));
  return out;
}
