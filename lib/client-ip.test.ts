import { afterEach, describe, expect, it, vi } from "vitest";
import { clientIpFromHeaders } from "./client-ip";

const h = (xff?: string, realIp?: string) => new Headers({ ...(xff ? { "x-forwarded-for": xff } : {}), ...(realIp ? { "x-real-ip": realIp } : {}) });

describe("IP do cliente", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("padrão: último salto (o que o proxy da frente viu); o primeiro é forjável", () => {
    expect(clientIpFromHeaders(h("6.6.6.6, 200.1.1.1"))).toBe("200.1.1.1");
    expect(clientIpFromHeaders(h(undefined, "9.9.9.9"))).toBe("9.9.9.9");
    expect(clientIpFromHeaders(h())).toBeUndefined();
  });
  it("com o Worker da Cloudflare na frente (2 saltos confiáveis) vale o penúltimo, não o IP da Cloudflare", () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "2");
    expect(clientIpFromHeaders(h("6.6.6.6, 200.1.1.1, 172.64.0.1"))).toBe("200.1.1.1");
    expect(clientIpFromHeaders(h("200.1.1.1"))).toBe("200.1.1.1");
  });
});
