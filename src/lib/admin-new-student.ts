/** Admin “Novo Aluno” panel helpers (testable, no I/O). */

import type { AppRole } from "@/lib/constants";
import { isAdminRole } from "@/lib/access";
import type { RegistrationAudience } from "@/lib/registration-flows";

/** Only full admin may create students from /alunos. Not academy_limited / professor / aluno. */
export function canCreateStudentViaAdmin(roles: AppRole[]): boolean {
  return isAdminRole(roles);
}

export type AdminNewStudentPayloadInput = {
  fullName: string;
  whatsapp: string;
  academyId: string;
  belt: string;
  billingTaxId: string;
  birthDate: string;
  guardianName?: string | null;
  registrationAudience: RegistrationAudience;
  planId?: string | null;
  paymentMethod?: string | null;
  installments?: number | null;
  trainingDays?: number | null;
  /** Arguments of approve_enrollment_with_terms (without _student_id), applied right after creation. */
  commercialTerms?: Record<string, unknown> | null;
};

/** Body for register-student with admin_created (password omitted → edge generates secure random). */
export function buildAdminRegisterStudentBody(input: AdminNewStudentPayloadInput): Record<string, unknown> {
  const isVeteran = input.registrationAudience === "veterano";
  const commercialTerms = isVeteran ? null : input.commercialTerms ?? null;
  const direct = !isVeteran && !commercialTerms;
  return {
    admin_created: true,
    full_name: input.fullName.trim(),
    whatsapp: input.whatsapp,
    academy_id: input.academyId,
    belt: input.belt || "Branca",
    billing_tax_id: input.billingTaxId,
    birth_date: input.birthDate,
    guardian_name: input.guardianName?.trim() || null,
    registration_audience: input.registrationAudience,
    plan_id: direct ? input.planId : null,
    payment_method: direct ? input.paymentMethod : null,
    installments:
      !direct || !input.paymentMethod || input.paymentMethod === "boleto"
        ? null
        : input.installments ?? 1,
    requested_training_days: isVeteran ? input.trainingDays ?? null : null,
    contract_type: "individual",
    ...(commercialTerms ? { commercial_terms: commercialTerms } : {}),
  };
}

export function adminCreatedShouldAutoApproveCadastral(): boolean {
  return true;
}

export function adminCreatedMarksPaymentPaid(): boolean {
  return false;
}
