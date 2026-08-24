import type { WorkOrderStatusValue } from "./work-order";

/**
 * Regras do portal do cliente.
 *
 * O portal é público (sem sessão) e autentica com CPF + número da OS. Por isso, tudo que
 * ele mostra é definido AQUI, uma vez só, e reaproveitado pelo servidor e pelo desktop —
 * para não existir uma versão do que é público em cada lugar.
 *
 * Nunca sai para o portal: observação do mecânico, custo de peça, margem, telefone/endereço
 * do cliente, dados de outras OS. Ver docs/security.md.
 */

// ---------------------------------------------------------------- CPF

/** Mantém só dígitos. */
export const onlyDigits = (value: string) => value.replace(/\D/g, "");

/** Valida CPF pelos dígitos verificadores (evita força bruta com número inventado). */
export function isValidCpf(value: string): boolean {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;

  const digit = (slice: number) => {
    let sum = 0;
    for (let i = 0; i < slice; i += 1) sum += Number(cpf[i]) * (slice + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10]);
}

/** 123.456.789-01 — usado só na exibição, nunca para comparar. */
export function formatCpf(value: string) {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11) return value;
  return `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`;
}

/** Esconde o miolo: 123.***.**9-01. O portal confirma a identidade sem expor o documento. */
export function maskCpf(value: string) {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11) return "***";
  return `${cpf.slice(0, 3)}.***.**${cpf.slice(8, 9)}-${cpf.slice(9)}`;
}

/** "Marcos Silva Pereira" -> "Marcos S. P." — o portal confirma sem expor o nome inteiro. */
export function maskName(name: string) {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts.slice(1).map((p) => `${p[0].toUpperCase()}.`).join(" ")}`;
}

/** ABC1D23 -> ABC-1**3. Confirma a moto ao dono sem publicar a placa inteira. */
export function maskPlate(plate: string | null | undefined) {
  if (!plate) return null;
  const clean = plate.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (clean.length < 5) return "***";
  return `${clean.slice(0, 3)}-${clean.slice(3, 4)}**${clean.slice(-1)}`;
}

// ---------------------------------------------------------------- Linha do tempo

export type PortalStepKey =
  | "RECEIVED" | "DIAGNOSIS" | "QUOTE" | "APPROVED" | "WAITING_PARTS"
  | "IN_PROGRESS" | "PARTS_REPLACED" | "QUALITY_CHECK" | "DONE" | "READY" | "DELIVERED" | "CANCELED";

export type PortalStep = {
  key: PortalStepKey;
  /** Texto que o cliente lê. Linguagem de balcão, não de sistema. */
  label: string;
  description: string;
  at: string | null;
  done: boolean;
  current: boolean;
};

/**
 * Passos exibidos, na ordem.
 *
 * `PARTS_REPLACED` e `WAITING_PARTS` são condicionais: só entram quando de fato aconteceram.
 * São exceções do fluxo, não etapas obrigatórias — marcar "Aguardando peça" como concluído
 * numa OS que nunca esperou peça é dizer ao cliente algo que não ocorreu.
 */
const stepOrder: Array<{ key: PortalStepKey; label: string; description: string; from: WorkOrderStatusValue[] }> = [
  { key: "RECEIVED", label: "Moto recebida", description: "Sua moto deu entrada na oficina.", from: ["OPEN"] },
  { key: "DIAGNOSIS", label: "Em diagnóstico", description: "Estamos identificando o que precisa ser feito.", from: ["DIAGNOSIS"] },
  { key: "QUOTE", label: "Orçamento enviado", description: "O orçamento foi preparado e aguarda sua aprovação.", from: ["QUOTE", "WAITING_APPROVAL"] },
  { key: "APPROVED", label: "Serviço aprovado", description: "Você aprovou o orçamento e o serviço foi liberado.", from: ["APPROVED"] },
  { key: "WAITING_PARTS", label: "Aguardando peça", description: "Estamos aguardando a chegada de uma peça.", from: ["WAITING_PARTS"] },
  { key: "IN_PROGRESS", label: "Manutenção iniciada", description: "A moto está na bancada com o mecânico.", from: ["IN_PROGRESS", "PAUSED"] },
  { key: "PARTS_REPLACED", label: "Peças trocadas", description: "As peças do serviço foram aplicadas na sua moto.", from: [] },
  { key: "QUALITY_CHECK", label: "Conferência final", description: "Revisando o serviço antes de liberar.", from: ["QUALITY_CHECK"] },
  { key: "DONE", label: "Manutenção concluída", description: "O serviço foi finalizado.", from: ["COMPLETED"] },
  { key: "READY", label: "Pronta para retirada", description: "Pode vir buscar a moto na oficina.", from: ["READY"] },
  { key: "DELIVERED", label: "Moto entregue", description: "Serviço encerrado. Obrigado pela confiança!", from: ["DELIVERED"] },
];

export type PortalTimelineInput = {
  currentStatus: WorkOrderStatusValue;
  /** Histórico da OS, do mais antigo para o mais novo. */
  history: Array<{ toStatus: WorkOrderStatusValue; createdAt: string }>;
  /** Data da primeira troca de peça, se houve. */
  partsReplacedAt?: string | null;
};

/**
 * Converte o histórico interno da OS na linha do tempo que o cliente vê.
 * Um passo fica "done" quando já aconteceu; "current" é onde a OS está agora.
 */
export function buildPortalTimeline(input: PortalTimelineInput): PortalStep[] {
  if (input.currentStatus === "CANCELED") {
    const canceledAt = [...input.history].reverse().find((h) => h.toStatus === "CANCELED")?.createdAt ?? null;
    return [{ key: "CANCELED", label: "Serviço cancelado", description: "Este atendimento foi cancelado. Fale com a oficina.", at: canceledAt, done: true, current: true }];
  }

  const firstAt = (statuses: WorkOrderStatusValue[]) =>
    input.history.find((h) => statuses.includes(h.toStatus))?.createdAt ?? null;

  const happened = (step: (typeof stepOrder)[number]) => {
    if (step.key === "PARTS_REPLACED") return Boolean(input.partsReplacedAt);
    if (step.key === "WAITING_PARTS") return input.currentStatus === "WAITING_PARTS" || firstAt(step.from) !== null;
    return true;
  };

  const visible = stepOrder.filter(happened);
  const reachedIndex = visible.reduce((max, step, index) => {
    if (step.key === "PARTS_REPLACED") return Math.max(max, index);
    return step.from.includes(input.currentStatus) ? Math.max(max, index) : max;
  }, 0);

  return visible.map((step, index) => {
    const at = step.key === "PARTS_REPLACED" ? (input.partsReplacedAt ?? null) : firstAt(step.from);
    return {
      key: step.key,
      label: step.label,
      description: step.description,
      at,
      done: at !== null || index < reachedIndex,
      current: index === reachedIndex,
    };
  });
}

/** Frase curta de topo — é o que o cliente lê antes de qualquer detalhe. */
export function portalHeadline(status: WorkOrderStatusValue): { title: string; tone: "info" | "progress" | "ready" | "done" | "canceled" } {
  switch (status) {
    case "READY": return { title: "Sua moto está pronta para retirada", tone: "ready" };
    case "DELIVERED": return { title: "Serviço concluído e moto entregue", tone: "done" };
    case "CANCELED": return { title: "Atendimento cancelado", tone: "canceled" };
    case "WAITING_APPROVAL": case "QUOTE": return { title: "Orçamento aguardando sua aprovação", tone: "info" };
    case "WAITING_PARTS": return { title: "Aguardando a chegada de uma peça", tone: "info" };
    case "COMPLETED": return { title: "Manutenção concluída — em conferência final", tone: "progress" };
    default: return { title: "Sua moto está em atendimento", tone: "progress" };
  }
}
