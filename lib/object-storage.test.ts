import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteObjects, deleteObjectsByPrefix, getObject, objectBackend, putObject } from "./object-storage";

const ENV = { SUPABASE_URL: "https://ref.supabase.co/", SUPABASE_SECRET_KEY: "chave-de-teste", SUPABASE_STORAGE_BUCKET: "fotos" };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function stubSupabase() {
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
}

describe("armazenamento de objetos", () => {
  it("escolhe o destino pelas variáveis: Supabase ou disco", () => {
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    expect(objectBackend()).toBe("disk");
    stubSupabase();
    expect(objectBackend()).toBe("supabase");
  });

  it("no Cloud Run sem Supabase recusa em vez de gravar no disco efêmero", () => {
    vi.stubEnv("K_SERVICE", "moto-os");
    vi.stubEnv("SUPABASE_URL", "https://ref.supabase.co");
    vi.stubEnv("SUPABASE_SECRET_KEY", "");
    expect(() => objectBackend()).toThrow("não configurado");
  });

  it("grava no bucket privado com upsert e a chave só no cabeçalho", async () => {
    stubSupabase();
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await putObject("media/org_1/abc.jpg", Buffer.from([1, 2, 3]), "image/jpeg");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe("https://ref.supabase.co/storage/v1/object/fotos/media/org_1/abc.jpg");
    expect(init.method).toBe("POST");
    expect(init.headers["x-upsert"]).toBe("true");
    expect(init.headers.authorization).toBe("Bearer chave-de-teste");
    expect(init.headers["content-type"]).toBe("image/jpeg");
  });

  it("falha de gravação vira erro (foto não some em silêncio)", async () => {
    stubSupabase();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 403 })));
    await expect(putObject("logos/x.png", Buffer.from([1]), "image/png")).rejects.toThrow("HTTP 403");
  });

  it("lê pela rota autenticada; ausente ou erro de rede devolve null", async () => {
    stubSupabase();
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([9, 8]), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await getObject("logos/x.png")).toEqual(Buffer.from([9, 8]));
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe("https://ref.supabase.co/storage/v1/object/authenticated/fotos/logos/x.png");

    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 400 })));
    expect(await getObject("logos/nao-existe.png")).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    expect(await getObject("logos/x.png")).toBeNull();
  });

  it("recusa caminho que sairia do bucket (.., ., segmento vazio)", async () => {
    stubSupabase();
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([1]), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    for (const key of ["../outro-bucket/x.png", "logos/../../x", "logos//x.png", "./x"]) {
      expect(await getObject(key)).toBeNull();
      await expect(putObject(key, Buffer.from([1]), "image/png")).rejects.toThrow("inválido");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("apaga por chave e por pasta no Supabase (LGPD)", async () => {
    stubSupabase();
    const lists = [[{ name: "a.jpg", id: "1" }, { name: "b.png", id: "2" }], []];
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
      url.includes("/object/list/") ? Response.json(lists.shift()) : new Response("[]", { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await deleteObjectsByPrefix("media/org_1")).toBe(2);
    const del = fetchMock.mock.calls.find(([, init]) => init?.method === "DELETE")!;
    expect(del[0]).toBe("https://ref.supabase.co/storage/v1/object/fotos");
    expect(JSON.parse(String(del[1]!.body))).toEqual({ prefixes: ["media/org_1/a.jpg", "media/org_1/b.png"] });

    await expect(deleteObjects(["media/../x"])).rejects.toThrow("inválido");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    await expect(deleteObjects(["media/org_1/a.jpg"])).rejects.toThrow("HTTP 500");
  });
});
