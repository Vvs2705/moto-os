import { describe, expect, it } from "vitest";
import { buildPortalTimeline, isValidCpf, maskCpf, maskName, onlyDigits, portalHeadline } from "./portal";

describe("CPF do portal", () => {
  it("aceita CPF válido e rejeita inválido, repetido ou com tamanho errado", () => {
    expect(isValidCpf("529.982.247-25")).toBe(true);
    expect(isValidCpf("52998224725")).toBe(true);
    expect(isValidCpf("529.982.247-26")).toBe(false);
    expect(isValidCpf("111.111.111-11")).toBe(false);
    expect(isValidCpf("123")).toBe(false);
  });

  it("mascara documento e nome para o portal não expor dado pessoal completo", () => {
    expect(maskCpf("52998224725")).toBe("529.***.**7-25");
    expect(maskName("Marcos Silva Pereira")).toBe("Marcos S. P.");
    expect(maskName("Ana")).toBe("Ana");
    expect(onlyDigits("529.982.247-25")).toBe("52998224725");
  });
});

describe("linha do tempo do portal", () => {
  const history = [
    { toStatus: "OPEN" as const, createdAt: "2026-08-20T09:00:00.000Z" },
    { toStatus: "DIAGNOSIS" as const, createdAt: "2026-08-20T10:30:00.000Z" },
    { toStatus: "APPROVED" as const, createdAt: "2026-08-21T08:00:00.000Z" },
    { toStatus: "IN_PROGRESS" as const, createdAt: "2026-08-21T09:15:00.000Z" },
  ];

  it("marca o passo atual e os concluídos, com as datas do histórico", () => {
    const steps = buildPortalTimeline({ currentStatus: "IN_PROGRESS", history });

    const received = steps.find((s) => s.key === "RECEIVED")!;
    expect(received).toMatchObject({ done: true, current: false, at: "2026-08-20T09:00:00.000Z" });
    expect(steps.find((s) => s.key === "IN_PROGRESS")).toMatchObject({ current: true, done: true });
    expect(steps.find((s) => s.key === "READY")).toMatchObject({ done: false, current: false, at: null });
  });

  it("só mostra 'peças trocadas' quando realmente houve troca", () => {
    expect(buildPortalTimeline({ currentStatus: "IN_PROGRESS", history }).some((s) => s.key === "PARTS_REPLACED")).toBe(false);

    const withParts = buildPortalTimeline({ currentStatus: "IN_PROGRESS", history, partsReplacedAt: "2026-08-21T11:00:00.000Z" });
    expect(withParts.find((s) => s.key === "PARTS_REPLACED")).toMatchObject({ done: true, at: "2026-08-21T11:00:00.000Z" });
  });

  it("colapsa para um único passo quando a OS foi cancelada", () => {
    const steps = buildPortalTimeline({ currentStatus: "CANCELED", history: [...history, { toStatus: "CANCELED", createdAt: "2026-08-22T12:00:00.000Z" }] });
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ key: "CANCELED", at: "2026-08-22T12:00:00.000Z" });
  });

  it("dá a manchete certa para o estado da OS", () => {
    expect(portalHeadline("READY").tone).toBe("ready");
    expect(portalHeadline("READY").title).toMatch(/pronta para retirada/i);
    expect(portalHeadline("WAITING_APPROVAL").title).toMatch(/aprova/i);
    expect(portalHeadline("IN_PROGRESS").tone).toBe("progress");
  });
});

it("aguardando peça só aparece quando a OS realmente esperou peça", () => {
  // OS que foi direto para a bancada: o cliente não pode ler "Aguardando peça — concluído"
  const semEspera = buildPortalTimeline({
    currentStatus: "IN_PROGRESS",
    history: [
      { toStatus: "OPEN", createdAt: "2026-08-20T10:00:00.000Z" },
      { toStatus: "APPROVED", createdAt: "2026-08-20T11:00:00.000Z" },
      { toStatus: "IN_PROGRESS", createdAt: "2026-08-20T12:00:00.000Z" },
    ],
  });
  expect(semEspera.some((s) => s.key === "WAITING_PARTS")).toBe(false);
  expect(semEspera.find((s) => s.key === "IN_PROGRESS")?.current).toBe(true);

  // OS que passou por espera de peça: o passo aparece e fica marcado como cumprido
  const comEspera = buildPortalTimeline({
    currentStatus: "IN_PROGRESS",
    history: [
      { toStatus: "OPEN", createdAt: "2026-08-20T10:00:00.000Z" },
      { toStatus: "WAITING_PARTS", createdAt: "2026-08-21T09:00:00.000Z" },
      { toStatus: "IN_PROGRESS", createdAt: "2026-08-22T09:00:00.000Z" },
    ],
  });
  const espera = comEspera.find((s) => s.key === "WAITING_PARTS");
  expect(espera?.done).toBe(true);
  expect(espera?.at).toBe("2026-08-21T09:00:00.000Z");
});
