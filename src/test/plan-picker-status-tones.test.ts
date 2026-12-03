import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { CatalogPlanRef } from "@/lib/commercial-terms";
import {
  CUSTOM_FAMILY_PLAN_LABEL,
  CUSTOM_INDIVIDUAL_PLAN_LABEL,
  groupFamilyPlans,
  groupIndividualPlans,
  planCategoryLabel,
} from "@/lib/plan-picker";
import {
  STATUS_TONE_CLASSES,
  STATUS_TONE_COLORS,
  contrastRatio,
  statusToneFor,
  type StatusTone,
} from "@/lib/status-tones";
import { consentStatusClass } from "@/lib/image-consent";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

let seq = 0;
const plan = (over: Partial<CatalogPlanRef>): CatalogPlanRef => ({
  id: `p${++seq}`,
  name: "Plano",
  monthly_price: 100,
  audience: "new_student",
  category: "pacote",
  plan_kind: "mensal",
  duration_months: 1,
  training_days_per_week: 1,
  package_total_amount: 100,
  billing_mode: "machine_prepaid",
  active: true,
  ...over,
});

const individual = [
  plan({ name: "Anual 3x", plan_kind: "anual", duration_months: 12, training_days_per_week: 3, package_total_amount: 2500 }),
  plan({ name: "Mensal 5x", training_days_per_week: 5, package_total_amount: 250, category: "mensalidade" }),
  plan({ name: "Semestral 1x", plan_kind: "semestral", duration_months: 6, training_days_per_week: 1, package_total_amount: 990 }),
  plan({ name: "Mensal 1x", training_days_per_week: 1, package_total_amount: 180, category: "mensalidade" }),
  plan({ name: "Trimestral 2x", plan_kind: "trimestral", duration_months: 3, training_days_per_week: 2, package_total_amount: 540 }),
  plan({ name: "Mensal 2x", training_days_per_week: 2, package_total_amount: 210, category: "mensalidade" }),
  plan({ name: "Veterano Anual", audience: "veterano", plan_kind: "anual", duration_months: 12, training_days_per_week: null, package_total_amount: 1320 }),
  plan({ name: "Inativo", active: false }),
];
const family = [
  plan({ name: "Familiar 2 — 3x", audience: "familia", category: "familia_2", training_days_per_week: 3, package_total_amount: 570 }),
  plan({ name: "Familiar 2 — 1x", audience: "familia", category: "familia_2", training_days_per_week: 1, package_total_amount: 420 }),
  plan({ name: "Familiar 1 — 5x", audience: "familia", category: "familia_1", training_days_per_week: 5, package_total_amount: 450 }),
  plan({ name: "Familiar 3 — 2x", audience: "familia", category: "familia_3", training_days_per_week: 2, package_total_amount: 600 }),
  plan({ name: "Familiar 1 — 1x", audience: "familia", category: "familia_1", training_days_per_week: 1, package_total_amount: 320 }),
];

describe("seletor de planos individuais", () => {
  const groups = groupIndividualPlans([...individual, ...family]);

  it("não mistura planos familiares nem inativos", () => {
    const names = groups.flatMap((g) => g.plans.map((p) => p.name));
    expect(names.some((n) => n.startsWith("Familiar"))).toBe(false);
    expect(names).not.toContain("Inativo");
  });

  it("organiza por vigência e, dentro dela, por frequência crescente", () => {
    expect(groups.map((g) => g.label)).toEqual(["Mensal", "Trimestral", "Semestral", "Anual"]);
    expect(groups[0].plans.map((p) => p.name)).toEqual(["Mensal 1x", "Mensal 2x", "Mensal 5x"]);
    expect(groups[3].plans.map((p) => p.name)).toEqual(["Anual 3x", "Veterano Anual"]);
  });

  it("preserva os valores cadastrados e descreve a categoria", () => {
    expect(groups[0].plans[0].package_total_amount).toBe(180);
    expect(planCategoryLabel(individual[6])).toContain("Veterano");
    expect(planCategoryLabel(family[0])).toBe("Família");
  });
});

describe("seletor de planos familiares", () => {
  it("exibe somente planos familiares, por integrantes e frequência crescente", () => {
    const groups = groupFamilyPlans([...individual, ...family]);
    expect(groups.map((g) => g.label)).toEqual([
      "Plano Familiar 1 — 1 integrante · Mensal",
      "Plano Familiar 2 — 2 integrantes · Mensal",
      "Plano Familiar 3 — 3 integrantes · Mensal",
    ]);
    expect(groups[0].plans.map((p) => p.name)).toEqual(["Familiar 1 — 1x", "Familiar 1 — 5x"]);
    expect(groups[1].plans.map((p) => p.name)).toEqual(["Familiar 2 — 1x", "Familiar 2 — 3x"]);
    expect(groups.flatMap((g) => g.plans).some((p) => p.audience !== "familia")).toBe(false);
  });

  it("respeita a quantidade de integrantes conhecida", () => {
    const two = groupFamilyPlans(family, 2);
    expect(two).toHaveLength(1);
    expect(two[0].plans.every((p) => p.category === "familia_2")).toBe(true);
    expect(groupFamilyPlans(family, 4)).toEqual([]);
  });

  it("os rótulos de valor combinado são os solicitados", () => {
    expect(CUSTOM_INDIVIDUAL_PLAN_LABEL).toBe("Plano personalizado — Valor combinado");
    expect(CUSTOM_FAMILY_PLAN_LABEL).toBe("Plano familiar personalizado — Valor combinado");
  });
});

describe("condições comerciais compartilhadas", () => {
  const fields = read("src/components/CommercialTermsFields.tsx");
  const adminPaths = {
    approval: read("src/components/EnrollmentCommercialDialog.tsx"),
    planEditor: read("src/components/StudentPlanEditor.tsx"),
    veteran: read("src/components/VeteranPeriodDialog.tsx"),
    newStudent: read("src/components/AdminNewStudentDialog.tsx"),
    familyWizard: read("src/components/family/FamilyRegistrationWizard.tsx"),
  };

  it("reutiliza a funcionalidade personalizada existente", () => {
    expect(fields).toContain("buildCustomCommercialSnapshot");
    expect(adminPaths.approval).toContain('"approve_enrollment_with_terms"');
    expect(adminPaths.planEditor).toContain('"define_student_commercial_terms"');
    expect(adminPaths.veteran).toContain('"define_student_commercial_terms"');
  });

  it.each(Object.entries(adminPaths))("o caminho administrativo %s usa o formulário compartilhado", (_name, source) => {
    expect(source).toContain("useCommercialTermsForm(");
    expect(source).toContain("<CommercialTermsFields");
  });

  it("só mostra os campos negociados e a forma de pagamento no momento certo", () => {
    expect(fields).toContain('{mode === "custom" ? (');
    expect(fields).toContain("{form.conditionsReady ? (");
    expect(fields.indexOf("{form.conditionsReady ? (")).toBeLessThan(fields.indexOf("Forma de pagamento</Label>"));
    expect(fields.indexOf("<CommercialPlanPicker")).toBeLessThan(fields.indexOf("Forma de pagamento</Label>"));
  });
});

describe("indicadores de situação", () => {
  const tones: StatusTone[] = ["pending", "positive", "negative", "neutral"];

  it.each(tones)("o tom %s tem contraste WCAG AA (4,5:1) e as classes repetem as cores", (tone) => {
    const { background, text, border } = STATUS_TONE_COLORS[tone];
    expect(contrastRatio(text, background)).toBeGreaterThanOrEqual(4.5);
    const classes = STATUS_TONE_CLASSES[tone];
    expect(classes).toContain(`bg-[${background}]`);
    expect(classes).toContain(`text-[${text}]`);
    expect(classes).toContain(`border-[${border}]`);
  });

  it("usa amarelo/âmbar, verde, vermelho e cinza claros sobre fundos escuros", () => {
    const lum = (hex: string) => contrastRatio(hex, "#000000");
    for (const tone of tones) {
      const { background, text } = STATUS_TONE_COLORS[tone];
      expect(lum(text)).toBeGreaterThan(lum(background));
    }
    expect(STATUS_TONE_COLORS.pending.background).toBe("#451a03");
    expect(STATUS_TONE_COLORS.positive.background).toBe("#052e16");
    expect(STATUS_TONE_COLORS.negative.background).toBe("#450a0a");
  });

  it.each([
    ["Pendente de aprovação", "pending"],
    ["PENDENTE DE VALIDAÇÃO", "pending"],
    ["Aprovado — aguardando pagamento", "pending"],
    ["Em análise", "pending"],
    ["Vence breve", "pending"],
    ["AUTORIZADO", "positive"],
    ["Ativo", "positive"],
    ["Aprovado", "positive"],
    ["Pago", "positive"],
    ["Em dia", "positive"],
    ["NÃO AUTORIZADO", "negative"],
    ["REVOGADO", "negative"],
    ["Atrasado", "negative"],
    ["Pagamento vencido", "negative"],
    ["Rejeitado", "negative"],
    ["SEM REGISTRO DE AUTORIZAÇÃO", "neutral"],
    ["Inativo", "neutral"],
    ["Sem cobrança", "neutral"],
  ])("classifica %s como %s", (label, tone) => {
    expect(statusToneFor(label)).toBe(tone);
  });

  it("a autorização de imagem usa os tons legíveis", () => {
    expect(consentStatusClass("PENDENTE DE VALIDAÇÃO")).toBe(STATUS_TONE_CLASSES.pending);
    expect(consentStatusClass("NÃO AUTORIZADO")).toBe(STATUS_TONE_CLASSES.negative);
    expect(consentStatusClass("AUTORIZADO")).toBe(STATUS_TONE_CLASSES.positive);
  });

  it("não restam texto vermelho/âmbar escuro sobre fundo translúcido nos indicadores", () => {
    for (const file of ["src/lib/image-consent.ts", "src/pages/Alunos.tsx", "src/pages/Financeiro.tsx", "src/pages/MeuFinanceiro.tsx"]) {
      const source = read(file);
      expect(source, file).not.toMatch(/text-(red|amber|emerald|orange)-[89]00/);
      expect(source, file).not.toContain("bg-destructive/10\"");
    }
  });
});
