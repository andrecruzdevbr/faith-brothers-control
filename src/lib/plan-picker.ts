import { parseFamilyPlanModel } from "@/lib/plans";
import type { CatalogPlanRef } from "@/lib/commercial-terms";

/** Valor da opção de condição negociada no seletor de planos. */
export const CUSTOM_PLAN_OPTION = "__custom__";
export const CUSTOM_INDIVIDUAL_PLAN_LABEL = "Plano personalizado — Valor combinado";
export const CUSTOM_FAMILY_PLAN_LABEL = "Plano familiar personalizado — Valor combinado";

export type PlanPickerGroup = {
  key: string;
  label: string;
  plans: CatalogPlanRef[];
};

const DURATION_ORDER = [1, 3, 6, 12];
const DURATION_LABELS: Record<number, string> = {
  1: "Mensal",
  3: "Trimestral",
  6: "Semestral",
  12: "Anual",
};
const KIND_MONTHS: Record<string, number> = { mensal: 1, trimestral: 3, semestral: 6, anual: 12 };

export function planDurationMonths(plan: Pick<CatalogPlanRef, "duration_months" | "plan_kind">): number {
  const months = Number(plan.duration_months);
  if (Number.isFinite(months) && months > 0) return months;
  return KIND_MONTHS[String(plan.plan_kind ?? "").toLowerCase()] ?? 0;
}

export function durationLabel(months: number): string {
  return DURATION_LABELS[months] ?? (months > 0 ? `${months} meses` : "Avulso");
}

export function durationDetail(months: number): string {
  if (months <= 0) return "avulso";
  return `${months} ${months === 1 ? "mês" : "meses"}`;
}

export function frequencyLabel(days: number | null | undefined): string {
  const value = Number(days);
  if (!Number.isFinite(value) || value <= 0) return "Frequência conforme o plano";
  return `${value}x por semana`;
}

const AUDIENCE_LABELS: Record<string, string> = {
  new_student: "Iniciante",
  veterano: "Veterano",
  familia: "Família",
};
const CATEGORY_LABELS: Record<string, string> = {
  mensalidade: "Mensalidade",
  pacote: "Pacote",
  veterano: "Veterano",
};

/** Categoria exibida (quando aplicável): público e tipo do plano, sem repetir termos. */
export function planCategoryLabel(plan: Pick<CatalogPlanRef, "audience" | "category" | "plan_kind">): string | null {
  const parts: string[] = [];
  const audience = AUDIENCE_LABELS[String(plan.audience ?? "").toLowerCase()];
  if (audience) parts.push(audience);
  const rawCategory = String(plan.category ?? "").toLowerCase();
  const family = rawCategory.match(/^familia_([123])$/);
  const category = family ? null : CATEGORY_LABELS[rawCategory];
  if (category && !parts.includes(category)) parts.push(category);
  return parts.length ? parts.join(" · ") : null;
}

export function planOfficialTotal(plan: Pick<CatalogPlanRef, "package_total_amount" | "monthly_price">): number {
  return Number(plan.package_total_amount || plan.monthly_price);
}

function compareByFrequency(a: CatalogPlanRef, b: CatalogPlanRef): number {
  const fa = Number(a.training_days_per_week);
  const fb = Number(b.training_days_per_week);
  const ha = Number.isFinite(fa) && fa > 0;
  const hb = Number.isFinite(fb) && fb > 0;
  if (ha && hb && fa !== fb) return fa - fb;
  if (ha !== hb) return ha ? -1 : 1;
  const audience = String(a.audience ?? "").localeCompare(String(b.audience ?? ""));
  if (audience !== 0) return audience;
  const price = planOfficialTotal(a) - planOfficialTotal(b);
  if (price !== 0) return price;
  return a.name.localeCompare(b.name, "pt-BR");
}

function durationRank(months: number): number {
  const index = DURATION_ORDER.indexOf(months);
  return index >= 0 ? index : DURATION_ORDER.length + months;
}

/** Planos individuais ativos, por vigência (mensal → anual) e frequência semanal crescente. */
export function groupIndividualPlans(plans: CatalogPlanRef[]): PlanPickerGroup[] {
  const buckets = new Map<number, CatalogPlanRef[]>();
  for (const plan of plans) {
    if (plan.active === false) continue;
    if (String(plan.audience ?? "").toLowerCase() === "familia") continue;
    const months = planDurationMonths(plan);
    buckets.set(months, [...(buckets.get(months) ?? []), plan]);
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => durationRank(a) - durationRank(b))
    .map(([months, list]) => ({
      key: `individual-${months}`,
      label: durationLabel(months),
      plans: [...list].sort(compareByFrequency),
    }));
}

export function familyModelLabel(model: number): string {
  return model === 1 ? "1 integrante" : `${model} integrantes`;
}

/**
 * Planos familiares ativos por quantidade de integrantes, vigência e frequência crescente.
 * Com a quantidade de integrantes conhecida, só aparecem os planos que cobrem exatamente esse
 * número (mesma regra aplicada na confirmação familiar).
 */
export function groupFamilyPlans(plans: CatalogPlanRef[], practitionerCount?: number | null): PlanPickerGroup[] {
  const known = practitionerCount != null && practitionerCount > 0;
  const buckets = new Map<string, { model: number; months: number; plans: CatalogPlanRef[] }>();
  for (const plan of plans) {
    if (plan.active === false) continue;
    if (String(plan.audience ?? "").toLowerCase() !== "familia") continue;
    const model = parseFamilyPlanModel(plan) ?? 0;
    if (known && model !== practitionerCount) continue;
    const months = planDurationMonths(plan);
    const key = `${model}-${months}`;
    const bucket = buckets.get(key) ?? { model, months, plans: [] };
    bucket.plans.push(plan);
    buckets.set(key, bucket);
  }
  return [...buckets.values()]
    .sort((a, b) => (a.model || 99) - (b.model || 99) || durationRank(a.months) - durationRank(b.months))
    .map((bucket) => ({
      key: `family-${bucket.model}-${bucket.months}`,
      label: bucket.model
        ? `Plano Familiar ${bucket.model} — ${familyModelLabel(bucket.model)} · ${durationLabel(bucket.months)}`
        : `Outros planos familiares · ${durationLabel(bucket.months)}`,
      plans: [...bucket.plans].sort(compareByFrequency),
    }));
}
