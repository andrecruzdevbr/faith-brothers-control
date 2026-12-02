import { describe, expect, it } from "vitest";
import {
  billingAmountFromContract,
  buildCommercialSnapshot,
  buildCustomCommercialSnapshot,
  isCustomContractWithoutCatalogPlan,
  needsAdminCommercialDefinition,
  negotiatedValueChangesCatalog,
  officialContractedTotal,
  publicRegistrationCreatesCharges,
  roundMoney,
  splitInstallments,
  stripPublicCommercialFields,
} from "@/lib/commercial-terms";

const officialPlan = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Semestral 3x",
  monthly_price: 192.5,
  package_total_amount: 1155,
  duration_months: 6,
  training_days_per_week: 3,
  audience: "new_student",
  category: "semestral",
  billing_mode: "machine_prepaid",
  allows_installments: true,
  max_installments: 6,
  active: true,
};

describe("commercial terms", () => {
  it("splits 1000 into five exact installments of 200", () => {
    expect(splitInstallments(1000, 5)).toEqual([200, 200, 200, 200, 200]);
  });

  it("keeps installment cents consistent with the contracted total", () => {
    const parts = splitInstallments(1000, 3);
    const sum = roundMoney(parts.reduce((acc, part) => acc + part, 0));
    expect(sum).toBe(1000);
    expect(parts).toEqual([333.34, 333.33, 333.33]);
  });

  it("uses the official total and does not change the catalog", () => {
    const snapshot = buildCommercialSnapshot({
      mode: "official",
      plan: officialPlan,
      paymentMethod: "pix",
      contractedTotal: 1,
    });
    expect(snapshot.contractedTotal).toBe(1155);
    expect(snapshot.catalogTotal).toBe(officialContractedTotal(officialPlan));
    expect(negotiatedValueChangesCatalog()).toBe(false);
  });

  it("splits a negotiated semester into six installments of 150", () => {
    const snapshot = buildCustomCommercialSnapshot({
      planName: "Semestral negociado",
      weeklyFrequency: 3,
      durationMonths: 6,
      paymentMethod: "cartao_credito",
      installments: 6,
      contractedTotal: 900,
    });
    expect(snapshot.planId).toBeNull();
    expect(snapshot.catalogTotal).toBe(0);
    expect(snapshot.installmentAmounts).toEqual([150, 150, 150, 150, 150, 150]);
    expect(negotiatedValueChangesCatalog()).toBe(false);
  });

  it("keeps a negotiated total only on the student snapshot", () => {
    const snapshot = buildCommercialSnapshot({
      mode: "custom",
      plan: officialPlan,
      paymentMethod: "cartao_credito",
      installments: 5,
      contractedTotal: 1000,
    });
    expect(snapshot.contractedTotal).toBe(1000);
    expect(snapshot.catalogTotal).toBe(1155);
    expect(snapshot.installmentAmounts).toEqual([200, 200, 200, 200, 200]);
    expect(snapshot.planId).toBe(officialPlan.id);
  });

  it("accepts a negotiated contract that has no catalog plan", () => {
    expect(isCustomContractWithoutCatalogPlan({
      mode: "custom",
      plan_id: null,
      billing_mode_snapshot: "machine_prepaid",
      contracted_total: 900,
      payment_method: "cartao_credito",
    })).toBe(true);
    expect(isCustomContractWithoutCatalogPlan({
      mode: "official",
      plan_id: "plan-1",
      billing_mode_snapshot: "machine_prepaid",
      contracted_total: 180,
    })).toBe(false);
    expect(isCustomContractWithoutCatalogPlan({
      mode: "custom",
      plan_id: null,
      billing_mode_snapshot: "asaas_monthly",
      contracted_total: 150,
    })).toBe(false);
  });

  it("blocks incomplete approval and strips public commercial fields", () => {
    expect(needsAdminCommercialDefinition({
      status: "pendente_aprovacao",
      plan_id: null,
      registration_audience: "new_student",
    })).toBe(true);
    expect(needsAdminCommercialDefinition({
      status: "pendente_aprovacao",
      plan_id: "plan-1",
      registration_audience: "new_student",
    })).toBe(true);
    expect(needsAdminCommercialDefinition({
      status: "pendente_aprovacao",
      plan_id: null,
      registration_audience: "veterano",
      requested_training_days: 3,
    })).toBe(true);
    expect(needsAdminCommercialDefinition({
      status: "pendente_aprovacao",
      approved_at: "2026-01-01",
      plan_id: "plan-1",
    })).toBe(false);
    expect(needsAdminCommercialDefinition({
      status: "ativo",
      approved_at: "2026-01-01",
      plan_id: "plan-1",
    })).toBe(false);
    const stripped = stripPublicCommercialFields({
      plan_id: "plan-1",
      payment_method: "pix",
      installments: 5,
      requested_training_days: 3,
    }, false);
    expect(stripped.plan_id).toBeNull();
    expect(stripped.payment_method).toBeNull();
    expect(publicRegistrationCreatesCharges()).toBe(false);
  });

  it("bills the contracted monthly amount when it exists", () => {
    expect(billingAmountFromContract({ contractedMonthly: 180, catalogMonthly: 230 })).toBe(180);
    expect(billingAmountFromContract({ contractedMonthly: null, catalogMonthly: 230 })).toBe(230);
  });
});
