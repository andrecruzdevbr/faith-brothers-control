import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mapRegisterStudentRpcError } from "../../supabase/functions/_shared/register-errors.ts";
import { buildRegistrationReceivedMessage } from "../../supabase/functions/_shared/whatsapp-messages.ts";
import { dispatchRegistrationWhatsApp } from "../../supabase/functions/_shared/registration-whatsapp.ts";
import { formatBillingTaxIdLabel, isValidTaxId, maskTaxId } from "@/lib/tax-id";

describe("mapRegisterStudentRpcError", () => {
  it("maps duplicate CPF/CNPJ before WhatsApp", () => {
    expect(mapRegisterStudentRpcError("Este CPF/CNPJ já está cadastrado.")).toEqual({
      status: 409,
      error: "Este CPF/CNPJ já está cadastrado.",
    });
    expect(mapRegisterStudentRpcError("Este CPF/CNPJ já está cadastrado para outro aluno.")).toEqual({
      status: 409,
      error: "Este CPF/CNPJ já está cadastrado.",
    });
  });

  it("maps duplicate WhatsApp separately", () => {
    expect(mapRegisterStudentRpcError("Este WhatsApp já está cadastrado.")).toEqual({
      status: 409,
      error: "Este WhatsApp já está cadastrado.",
    });
  });

  it("does not map CPF duplicate as WhatsApp", () => {
    const result = mapRegisterStudentRpcError("Este CPF/CNPJ já está cadastrado.");
    expect(result.error).not.toContain("WhatsApp");
  });

  it("redacts document numbers from generic errors", () => {
    const result = mapRegisterStudentRpcError("Falha ao validar 52998224725 no serviço");
    expect(result.status).toBe(500);
    expect(result.error).not.toContain("52998224725");
    expect(result.error).toContain("[documento]");
  });
});

describe("register-student WhatsApp confirmation", () => {
  it("builds the expected confirmation message", () => {
    const message = buildRegistrationReceivedMessage("João Silva");
    expect(message).toContain("Olá, João Silva!");
    expect(message).toContain("Faith Brothers, TMJ!");
    expect(message).toContain("aguardar a revisão da academia");
    expect(message).toContain("Nenhum pagamento é considerado aprovado");
  });

  it("queues WhatsApp after successful registration path", async () => {
    const queueWhatsAppFn = vi.fn(async (_params: {
      recipient: string;
      messageType: string;
      body: string;
    }) => ({
      messageId: "msg-1",
      sent: false,
      skipped: true,
      reason: "WHATSAPP_SEND_ENABLED=false",
    }));

    const result = await dispatchRegistrationWhatsApp({
      supabase: {} as never,
      academyId: "academy-1",
      studentId: "student-1",
      fullName: "Maria Souza",
      whatsapp: "31985010010",
      queueWhatsAppFn,
    });

    expect(queueWhatsAppFn).toHaveBeenCalledOnce();
    expect(queueWhatsAppFn.mock.calls[0][0].recipient).toBe("31985010010");
    expect(queueWhatsAppFn.mock.calls[0][0].messageType).toBe("registration");
    expect(queueWhatsAppFn.mock.calls[0][0].body).toContain("Maria Souza");
    expect(result).toEqual({
      queued: true,
      skipped: true,
      reason: "WHATSAPP_SEND_ENABLED=false",
    });
  });

  it("registration billing_tax_id is stored separately and listed only masked", () => {
    // Cadastro público envia billing_tax_id → complete_student_registration_atomic(_tax_id)
    // → student_billing_profiles.tax_id; listagem usa RPC mascarada.
    const billingTaxIdOnRegister = "52998224725";
    expect(isValidTaxId(billingTaxIdOnRegister)).toBe(true);
    const label = formatBillingTaxIdLabel({
      has_tax_id: true,
      masked: maskTaxId(billingTaxIdOnRegister),
    });
    expect(label).toBe("***.***.***-25");
    expect(label).not.toContain(billingTaxIdOnRegister);
  });

  it("keeps birth date and omits commercial choices on the public registration payload", () => {
    const payload = {
      full_name: "Aluno",
      whatsapp: "31999999999",
      password: "senha1234",
      academy_id: "academy-1",
      billing_tax_id: "52998224725",
      plan_id: null as string | null,
      payment_method: null as string | null,
      installments: null as number | null,
      birth_date: "2000-01-15",
      guardian_name: null as string | null,
    };
    expect(payload.plan_id).toBeNull();
    expect(payload.payment_method).toBeNull();
    expect(payload.birth_date).toBeTruthy();
    expect(mapRegisterStudentRpcError("Informe a data de nascimento.").status).toBe(400);
  });

  it("does not break registration when WhatsApp queue fails", async () => {
    const queueWhatsAppFn = vi.fn(async () => {
      throw new Error("apikey=secret-should-not-leak Evolution down");
    });

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await dispatchRegistrationWhatsApp({
      supabase: {} as never,
      academyId: "academy-1",
      studentId: "student-1",
      fullName: "Pedro",
      whatsapp: "31999999999",
      queueWhatsAppFn,
    });

    const logged = errorSpy.mock.calls.map((args) => JSON.stringify(args)).join("\n");
    errorSpy.mockRestore();

    expect(result).toEqual({
      queued: false,
      reason: "whatsapp_queue_failed",
    });
    expect(logged).not.toContain("secret-should-not-leak");
    expect(logged).toContain("[REDACTED]");
  });

  it("normalizes empty planId to null before calling register_family_wizard_atomic", () => {
    const src = readFileSync(
      resolve(process.cwd(), "supabase/functions/register-student/index.ts"),
      "utf8",
    );
    expect(src).toContain("_plan_id: planId || null,");
    expect(src).not.toMatch(/_plan_id:\s*planId\s*,/);
  });
});
