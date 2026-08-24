import { describe, expect, it } from "vitest";
import { supportedRemoteEventTypes } from "../../packages/database-local/src/apply-remote";
import { syncEventTypes } from "../../packages/sync/src";
import { supportedSyncEventTypes } from "./apply-event";

/**
 * Um evento sem handler não quebra o build sozinho: no PUSH ele sobe, o servidor recusa com "Tipo de
 * evento não suportado" e o dado fica preso no outbox do dispositivo (foi o que aconteceu com
 * WorkOrderNotesUpdated); no PULL ele vira linha em sync_conflicts e o dado NUNCA chega na outra
 * bancada — a anotação do mecânico não aparecia e o comprovante saía sem o nome do responsável.
 * Este teste transforma os dois esquecimentos em falha de CI.
 *
 * Antes isto varria os arquivos procurando `eventType: "..."` por regex — emitir com variável ou
 * aspas simples escapava da rede. Agora a rede é o próprio vocabulário (`syncEventTypes`), que o
 * TypeScript já obriga todo emissor a usar: não há como escapar, e não há regex para enganar.
 */
const semHandlerPorEnquanto: string[] = [
  // vocabulário reservado: nenhum dos dois é emitido hoje (nem pelo desktop, nem pelo servidor).
  // Ao passar a emitir, tire daqui e escreva os DOIS handlers.
  "QuoteRejected",
  "AuditEventCreated",
];

describe("cobertura de eventos de sincronização", () => {
  it.each([
    ["servidor (push)", supportedSyncEventTypes],
    ["banco local (pull)", supportedRemoteEventTypes],
  ])("todo evento do vocabulário tem handler no %s", (_lado, supported) => {
    const orphans = syncEventTypes.filter((e) => !supported.includes(e) && !semHandlerPorEnquanto.includes(e)).sort();
    expect(orphans).toEqual([]);
  });

  it("a lista de exceções não guarda evento que já tem handler", () => {
    const desnecessarias = semHandlerPorEnquanto.filter((e) => supportedSyncEventTypes.includes(e) || supportedRemoteEventTypes.includes(e));
    expect(desnecessarias).toEqual([]);
  });
});
