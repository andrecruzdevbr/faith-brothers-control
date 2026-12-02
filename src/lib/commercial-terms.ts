/** Condições comerciais definidas pelo administrador. Não altera o catálogo. */

export type CommercialMode = "official" | "custom";

export type SupportedPaymentMethod =
  | "pix"
  | "boleto"
  | "cartao_credito"
  | "cartao_debito"
  | "dinheiro";

export const PAYMENT_METHOD_LABELS: Record<SupportedPaymentMethod, string> = {
  pix: "PIX",
  boleto: "Boleto",
  cartao_credito: "Cartão de crédito",
  cartao_debito: "Cartão de débito",
  dinheiro: "Dinheiro",
};

export type CatalogPlanRef = {
  id: string;
  name: string;
  monthly_price: number;
  audience?: string | null;
  category?: string | null;
  plan_kind?: string | null;
  duration_months?: number | null;
  training_days_per_week?: number | null;
  reference_monthly_price?: number | null;
  package_total_amount?: number | null;
  billing_mode?: string | null;
  allows_installments?: boolean | null;
  max_installments?: number | null;
  active?: boolean | null;
};

export type CommercialSnapshot = {
  mode: CommercialMode;
  planId: string | null;
  planName: string;
  audience: string | null;
  category: string | null;
  weeklyFrequency: number | null;
  durationMonths: number;
  billingMode: string;
  catalogTotal: number;
  catalogMonthly: number;
  contractedTotal: number;
  contractedMonthly: number;
  paymentMethod: SupportedPaymentMethod;
  installments: number | null;
  installmentAmounts: number[];
  startsOn: string | null;
  dueDay: number | null;
  recurring: boolean;
};

const METHODS: SupportedPaymentMethod[] = [
  "pix",
  "boleto",
  "cartao_credito",
  "cartao_debito",
  "dinheiro",
];

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return Number.NaN;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function splitInstallments(total: number, count: number): number[] {
  if (!Number.isInteger(count) || count < 1 || count > 24) {
    throw new Error("Quantidade de parcelas inválida.");
  }
  const cents = Math.round(roundMoney(total) * 100);
  if (!Number.isFinite(cents) || cents <= 0) {
    throw new Error("Valor contratado inválido.");
  }
  const base = Math.floor(cents / count);
  let remainder = cents - base * count;
  const parts: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const extra = remainder > 0 ? 1 : 0;
    if (remainder > 0) remainder -= 1;
    parts.push((base + extra) / 100);
  }
  const sumCents = parts.reduce((acc, part) => acc + Math.round(part * 100), 0);
  if (sumCents !== cents) {
    throw new Error("As parcelas não fecham com o valor contratado.");
  }
  return parts;
}

export function addMonths(isoDate: string, months: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) throw new Error("Data de início inválida.");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const target = new Date(year, month - 1 + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  const clamped = Math.min(day, lastDay);
  const result = new Date(target.getFullYear(), target.getMonth(), clamped);
  const y = result.getFullYear();
  const m = String(result.getMonth() + 1).padStart(2, "0");
  const d = String(result.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function paymentMethodsForPlan(plan: Pick<CatalogPlanRef, "billing_mode">): SupportedPaymentMethod[] {
  if (plan.billing_mode === "machine_prepaid" || plan.billing_mode === "machine_dropin") {
    return ["pix", "cartao_credito", "cartao_debito", "dinheiro"];
  }
  return ["boleto", "pix", "cartao_credito", "cartao_debito", "dinheiro"];
}

export function isSupportedPaymentMethod(value: string): value is SupportedPaymentMethod {
  return (METHODS as string[]).includes(value);
}

export function planDurationMonths(plan: Pick<CatalogPlanRef, "duration_months" | "billing_mode">): number {
  if (plan.duration_months && plan.duration_months > 0) return plan.duration_months;
  return plan.billing_mode === "asaas_monthly" ? 1 : 1;
}

export function officialContractedTotal(plan: CatalogPlanRef): number {
  const duration = planDurationMonths(plan);
  if (plan.package_total_amount && plan.package_total_amount > 0) {
    return roundMoney(plan.package_total_amount);
  }
  const monthly = plan.reference_monthly_price && plan.reference_monthly_price > 0
    ? plan.reference_monthly_price
    : plan.monthly_price;
  return roundMoney(monthly * duration);
}

export function officialMonthlyReference(plan: CatalogPlanRef): number {
  if (plan.reference_monthly_price && plan.reference_monthly_price > 0) {
    return roundMoney(plan.reference_monthly_price);
  }
  if (plan.billing_mode === "asaas_monthly" && plan.monthly_price > 0) {
    return roundMoney(plan.monthly_price);
  }
  const total = officialContractedTotal(plan);
  const duration = planDurationMonths(plan);
  return roundMoney(total / duration);
}

export type CommercialDraftInput = {
  mode: CommercialMode;
  plan: CatalogPlanRef;
  paymentMethod: string;
  installments?: number | null;
  contractedTotal?: number | null;
  startsOn?: string | null;
  dueDay?: number | null;
};

export function buildCommercialSnapshot(input: CommercialDraftInput): CommercialSnapshot {
  if (!input.plan?.id) throw new Error("Selecione um plano do catálogo.");
  if (input.plan.active === false) throw new Error("O plano selecionado está inativo.");
  if (!isSupportedPaymentMethod(input.paymentMethod)) {
    throw new Error("Forma de pagamento não suportada.");
  }
  const allowed = paymentMethodsForPlan(input.plan);
  if (!allowed.includes(input.paymentMethod)) {
    throw new Error("Esta forma de pagamento não é compatível com o plano.");
  }

  const catalogTotal = officialContractedTotal(input.plan);
  const catalogMonthly = officialMonthlyReference(input.plan);
  if (!Number.isFinite(catalogTotal) || catalogTotal <= 0) {
    throw new Error("O plano oficial não possui valor configurado.");
  }

  const duration = planDurationMonths(input.plan);
  const recurring = input.paymentMethod === "boleto";
  let installments: number | null = recurring ? null : Math.max(1, Number(input.installments || 1));
  if (!recurring && input.paymentMethod !== "cartao_credito") {
    installments = 1;
  }
  if (!recurring && input.paymentMethod === "cartao_credito") {
    const max = Math.max(1, Number(input.plan.max_installments || 12));
    const allows = input.plan.allows_installments !== false || input.mode === "custom";
    if (!allows) installments = 1;
    if ((installments ?? 1) > (input.mode === "custom" ? Math.max(max, 12) : max)) {
      throw new Error("Quantidade de parcelas acima do permitido para este plano.");
    }
  }

  let contractedTotal = catalogTotal;
  if (input.mode === "custom") {
    const negotiated = roundMoney(Number(input.contractedTotal));
    if (!Number.isFinite(negotiated) || negotiated <= 0) {
      throw new Error("Informe o valor negociado.");
    }
    contractedTotal = negotiated;
  }

  const contractedMonthly = recurring
    ? (input.mode === "custom" ? contractedTotal : catalogMonthly)
    : roundMoney(contractedTotal / duration);

  const installmentAmounts = recurring || !installments
    ? []
    : splitInstallments(contractedTotal, installments);

  if (input.dueDay != null && (input.dueDay < 1 || input.dueDay > 28)) {
    throw new Error("O dia de vencimento deve estar entre 1 e 28.");
  }

  return {
    mode: input.mode,
    planId: input.plan.id,
    planName: input.plan.name,
    audience: input.plan.audience ?? null,
    category: input.plan.category ?? input.plan.plan_kind ?? null,
    weeklyFrequency: input.plan.training_days_per_week ?? null,
    durationMonths: duration,
    billingMode: input.plan.billing_mode ?? "asaas_monthly",
    catalogTotal,
    catalogMonthly,
    contractedTotal,
    contractedMonthly,
    paymentMethod: input.paymentMethod,
    installments,
    installmentAmounts,
    startsOn: input.startsOn ?? null,
    dueDay: input.dueDay ?? null,
    recurring,
  };
}

export const CUSTOM_DURATION_OPTIONS = [
  { months: 1, label: "Mensal" },
  { months: 3, label: "Trimestral" },
  { months: 6, label: "Semestral" },
  { months: 12, label: "Anual" },
] as const;

/** Plano personalizado não cria item no catálogo e não herda preço oficial. */
export function buildCustomCommercialSnapshot(input: {
  planName: string;
  weeklyFrequency: number;
  durationMonths: number;
  paymentMethod: string;
  installments?: number | null;
  contractedTotal: number;
  startsOn?: string | null;
  dueDay?: number | null;
}): CommercialSnapshot {
  const planName = input.planName.trim();
  if (planName.length < 3) throw new Error("Informe o nome ou a descrição do plano.");
  if (![1, 2, 3, 5].includes(input.weeklyFrequency)) {
    throw new Error("Frequência semanal inválida.");
  }
  if (!CUSTOM_DURATION_OPTIONS.some((option) => option.months === input.durationMonths)) {
    throw new Error("Vigência inválida.");
  }
  if (!isSupportedPaymentMethod(input.paymentMethod)) {
    throw new Error("Forma de pagamento não suportada.");
  }
  const contractedTotal = roundMoney(Number(input.contractedTotal));
  if (!Number.isFinite(contractedTotal) || contractedTotal <= 0) {
    throw new Error("Informe o valor negociado.");
  }
  const recurring = input.paymentMethod === "boleto";
  let installments: number | null = recurring ? null : Math.max(1, Number(input.installments || 1));
  if (!recurring && input.paymentMethod !== "cartao_credito") installments = 1;
  if (!recurring && input.paymentMethod === "cartao_credito" && (installments ?? 1) > 12) {
    throw new Error("Quantidade de parcelas inválida.");
  }
  if (input.dueDay != null && (input.dueDay < 1 || input.dueDay > 28)) {
    throw new Error("O dia de vencimento deve estar entre 1 e 28.");
  }
  const contractedMonthly = recurring
    ? contractedTotal
    : roundMoney(contractedTotal / input.durationMonths);
  return {
    mode: "custom",
    planId: null,
    planName,
    audience: null,
    category: "personalizado",
    weeklyFrequency: input.weeklyFrequency,
    durationMonths: input.durationMonths,
    billingMode: recurring ? "asaas_monthly" : "machine_prepaid",
    catalogTotal: 0,
    catalogMonthly: 0,
    contractedTotal: recurring ? contractedMonthly : contractedTotal,
    contractedMonthly,
    paymentMethod: input.paymentMethod,
    installments,
    installmentAmounts: recurring || !installments ? [] : splitInstallments(contractedTotal, installments),
    startsOn: input.startsOn ?? null,
    dueDay: input.dueDay ?? null,
    recurring,
  };
}

/** O catálogo oficial permanece intacto: o negociado vive só no contrato do aluno. */
export function negotiatedValueChangesCatalog(): false {
  return false;
}

export type RegistrationCommercialCarrier = {
  plan_id?: string | null;
  payment_method?: string | null;
  installments?: number | null;
  requested_training_days?: number | null;
  responsible_weekly_frequency?: number | null;
  registration_audience?: string | null;
};

export function stripPublicCommercialFields<T extends RegistrationCommercialCarrier>(
  body: T,
  adminCreated: boolean,
): T {
  if (adminCreated) return body;
  return {
    ...body,
    plan_id: null,
    payment_method: null,
    installments: null,
    requested_training_days: null,
    responsible_weekly_frequency: null,
    registration_audience: null,
  };
}

export function publicRegistrationCreatesCharges(): false {
  return false;
}

export type PendingCommercialStudent = {
  status?: string | null;
  approved_at?: string | null;
  plan_id?: string | null;
  registration_audience?: string | null;
  requested_training_days?: number | null;
};

/**
 * Toda inscrição ainda não aprovada precisa de confirmação comercial do administrador.
 * Vale para iniciante, veterano e familiar, mesmo quando o cadastro antigo já trouxe plano ou frequência.
 * Aluno já aprovado ou com contrato formalizado não volta para esta etapa.
 */
export function needsAdminCommercialDefinition(student: PendingCommercialStudent): boolean {
  if (student.status !== "pendente_aprovacao") return false;
  if (student.approved_at) return false;
  return true;
}

export type AppliedCommercialTerm = {
  mode?: string | null;
  plan_id?: string | null;
  plan_name_snapshot?: string | null;
  weekly_frequency?: number | null;
  duration_months?: number | null;
  billing_mode_snapshot?: string | null;
  contracted_total?: number | null;
  contracted_monthly?: number | null;
  payment_method?: string | null;
  installments?: number | null;
  starts_on?: string | null;
};

/** A negotiated contract is valid without a catalog plan. */
export function isCustomContractWithoutCatalogPlan(term: AppliedCommercialTerm | null | undefined): boolean {
  const total = Number(term?.contracted_total);
  return term?.mode === "custom" && !term.plan_id && Number.isFinite(total) && total > 0
    && term.billing_mode_snapshot === "machine_prepaid";
}

export function billingAmountFromContract(input: {
  contractedMonthly: number | null | undefined;
  catalogMonthly: number;
}): number {
  const contracted = Number(input.contractedMonthly);
  if (Number.isFinite(contracted) && contracted > 0) return roundMoney(contracted);
  return roundMoney(input.catalogMonthly);
}
