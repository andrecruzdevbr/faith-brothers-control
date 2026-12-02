/**
 * Mensalidade presencial recorrente.
 * Não altera pacote antecipado, PIX nem boleto Asaas.
 */

export const IN_PERSON_MONTHLY_DUE_DAY = 15;

export type SettlementKind = "asaas_boleto" | "prepaid_package" | "monthly_in_person";

export type InPersonPhase = "pago" | "dentro_do_prazo" | "vencido";

const IN_PERSON_METHODS = new Set(["dinheiro", "cartao_debito", "cartao_credito"]);

export function brazilCivilDate(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function settlementKind(input: {
  paymentMethod: string;
  billingMode?: string | null;
  durationMonths: number;
  installments?: number | null;
}): SettlementKind {
  const method = input.paymentMethod;
  if (method === "boleto") return "asaas_boleto";
  if (method === "pix") return "prepaid_package";
  if (input.billingMode === "machine_dropin") return "prepaid_package";
  const duration = input.durationMonths;
  const installments = input.installments ?? 1;
  if (input.billingMode === "machine_prepaid" && (duration > 1 || installments > 1)) {
    return "prepaid_package";
  }
  if (IN_PERSON_METHODS.has(method) && duration === 1 && installments <= 1) {
    return "monthly_in_person";
  }
  if (IN_PERSON_METHODS.has(method) && input.billingMode === "asaas_monthly" && installments <= 1) {
    return "monthly_in_person";
  }
  return "prepaid_package";
}

export function competenceDueDate(referenceMonth: string, dueDay = IN_PERSON_MONTHLY_DUE_DAY): string {
  const match = /^(\d{4})-(\d{2})/.exec(referenceMonth);
  if (!match) throw new Error("Competência inválida.");
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) {
    throw new Error("O dia de vencimento deve estar entre 1 e 28.");
  }
  return `${match[1]}-${match[2]}-${String(dueDay).padStart(2, "0")}`;
}

export function inPersonMonthlyPhase(input: {
  dueDate: string;
  today: string;
  paid: boolean;
}): InPersonPhase {
  if (input.paid) return "pago";
  if (input.today <= input.dueDate) return "dentro_do_prazo";
  return "vencido";
}

/** Cobrança por atraso só de obrigação mensal presencial ainda pendente. */
export function shouldOpenLateCollection(input: {
  settlement: SettlementKind;
  phase: InPersonPhase;
  prepaidMonthCovered: boolean;
  alreadyCharged: boolean;
}): boolean {
  if (input.prepaidMonthCovered || input.alreadyCharged) return false;
  if (input.settlement !== "monthly_in_person") return false;
  return input.phase === "vencido";
}

export function confirmationCreatesAnotherCharge(alreadyPaid: boolean): boolean {
  return !alreadyPaid;
}
