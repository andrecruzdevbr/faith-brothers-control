import { describe, expect, it } from "vitest";
import {
  brazilCivilDate,
  competenceDueDate,
  confirmationCreatesAnotherCharge,
  inPersonMonthlyPhase,
  settlementKind,
  shouldOpenLateCollection,
} from "@/lib/in-person-monthly";

const prepaid = {
  settlement: "prepaid_package" as const,
  phase: "vencido" as const,
  prepaidMonthCovered: true,
  alreadyCharged: false,
};

describe("mensalidade presencial e pacote antecipado", () => {
  it("classifica pacote anual no cartão como quitação única", () => {
    expect(settlementKind({
      paymentMethod: "cartao_credito",
      billingMode: "machine_prepaid",
      durationMonths: 12,
      installments: 12,
    })).toBe("prepaid_package");
    expect(shouldOpenLateCollection(prepaid)).toBe(false);
  });

  it("classifica pacote semestral, trimestral e anual em débito como antecipados", () => {
    expect(settlementKind({
      paymentMethod: "cartao_credito",
      billingMode: "machine_prepaid",
      durationMonths: 6,
      installments: 6,
    })).toBe("prepaid_package");
    expect(settlementKind({
      paymentMethod: "dinheiro",
      billingMode: "machine_prepaid",
      durationMonths: 3,
      installments: 1,
    })).toBe("prepaid_package");
    expect(settlementKind({
      paymentMethod: "cartao_debito",
      billingMode: "machine_prepaid",
      durationMonths: 12,
      installments: 1,
    })).toBe("prepaid_package");
  });

  it("mantém PIX e boleto nos fluxos existentes", () => {
    expect(settlementKind({
      paymentMethod: "pix",
      billingMode: "machine_prepaid",
      durationMonths: 1,
      installments: 1,
    })).toBe("prepaid_package");
    expect(settlementKind({
      paymentMethod: "boleto",
      billingMode: "asaas_monthly",
      durationMonths: 1,
      installments: null,
    })).toBe("asaas_boleto");
  });

  it("trata mensalidade presencial em dinheiro, débito e crédito", () => {
    for (const paymentMethod of ["dinheiro", "cartao_debito", "cartao_credito"] as const) {
      expect(settlementKind({
        paymentMethod,
        billingMode: "machine_prepaid",
        durationMonths: 1,
        installments: 1,
      })).toBe("monthly_in_person");
    }
  });

  it("vence no dia 15 e permanece no prazo durante esse dia", () => {
    expect(competenceDueDate("2026-08-01", 15)).toBe("2026-08-15");
    expect(inPersonMonthlyPhase({
      dueDate: "2026-08-15",
      today: "2026-08-14",
      paid: false,
    })).toBe("dentro_do_prazo");
    expect(inPersonMonthlyPhase({
      dueDate: "2026-08-15",
      today: "2026-08-15",
      paid: false,
    })).toBe("dentro_do_prazo");
  });

  it("entra em atraso na virada para o dia 16 e quita depois sem duplicar", () => {
    const dueDate = competenceDueDate("2026-08-01", 15);
    expect(inPersonMonthlyPhase({ dueDate, today: "2026-08-16", paid: false })).toBe("vencido");
    expect(shouldOpenLateCollection({
      settlement: "monthly_in_person",
      phase: "vencido",
      prepaidMonthCovered: false,
      alreadyCharged: false,
    })).toBe(true);
    expect(inPersonMonthlyPhase({ dueDate, today: "2026-08-17", paid: true })).toBe("pago");
    expect(confirmationCreatesAnotherCharge(true)).toBe(false);
    expect(shouldOpenLateCollection({
      settlement: "monthly_in_person",
      phase: "pago",
      prepaidMonthCovered: false,
      alreadyCharged: true,
    })).toBe(false);
  });

  it("preserva vencimento legado diferente do dia 15", () => {
    expect(competenceDueDate("2026-08-01", 10)).toBe("2026-08-10");
    expect(inPersonMonthlyPhase({
      dueDate: "2026-08-10",
      today: "2026-08-10",
      paid: false,
    })).toBe("dentro_do_prazo");
    expect(inPersonMonthlyPhase({
      dueDate: "2026-08-10",
      today: "2026-08-11",
      paid: false,
    })).toBe("vencido");
  });

  it("não cobra contrato quitado nem família já coberta", () => {
    expect(shouldOpenLateCollection({
      settlement: "prepaid_package",
      phase: "vencido",
      prepaidMonthCovered: true,
      alreadyCharged: false,
    })).toBe(false);
    expect(shouldOpenLateCollection({
      settlement: "monthly_in_person",
      phase: "vencido",
      prepaidMonthCovered: true,
      alreadyCharged: false,
    })).toBe(false);
  });

  it("usa o dia civil de Brasília na virada do fuso", () => {
    expect(brazilCivilDate(new Date("2026-08-16T02:30:00.000Z"))).toBe("2026-08-15");
    expect(brazilCivilDate(new Date("2026-08-16T03:00:00.000Z"))).toBe("2026-08-16");
  });
});
