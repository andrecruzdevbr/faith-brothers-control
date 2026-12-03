/** Pure helpers for Family Plan registration V2 (testable, no I/O). */

import { BELTS } from "@/lib/constants";
import { emptyImageConsentForm, type ImageConsentFormValue } from "@/components/ImageConsentFields";
import { IMAGE_CONSENT_VERSION, validateConsentSubmission } from "@/lib/image-consent";
import { isMinor, validateStudentBirthFields } from "@/lib/student-age";

export const FAMILY_RELATIONSHIPS = [
  "filho",
  "filha",
  "cônjuge",
  "irmão",
  "irmã",
  "neto",
  "neta",
  "outro",
] as const;

export type FamilyRelationship = (typeof FAMILY_RELATIONSHIPS)[number];

export const MAX_BELT_DEGREES = 4;

export type FamilyWizardMemberDraft = {
  key: string;
  mode: "new" | "link";
  fullName: string;
  birthDate: string;
  belt: string;
  degrees: number;
  trainingDays: number;
  relationship: string;
  guardianName: string;
  notes: string;
  existingStudentId?: string;
  imageConsent?: ImageConsentFormValue;
};

export type FamilyWizardResponsibleDraft = {
  fullName: string;
  whatsapp: string;
  birthDate: string;
  billingTaxId: string;
  trains: boolean | null;
  belt: string;
  degrees: number;
  trainingDays: number;
  guardianName: string;
  familyName: string;
  password: string;
  confirmPassword: string;
};

export function createEmptyMemberDraft(trainingDays = 3): FamilyWizardMemberDraft {
  return {
    key: `m-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    mode: "new",
    fullName: "",
    birthDate: "",
    belt: "Branca",
    degrees: 0,
    trainingDays,
    relationship: "filho",
    guardianName: "",
    notes: "",
    imageConsent: emptyImageConsentForm(),
  };
}

export const PUBLIC_FAMILY_STEP_LABELS = [
  "Responsável financeiro",
  "Integrantes",
  "Resumo",
] as const;

/** Inscrição pública não passa pelas etapas de plano e pagamento. */
export function nextFamilyWizardStep(step: number, adminCreated: boolean): number {
  if (adminCreated) return Math.min(step + 1, 4);
  if (step <= 0) return 2;
  return 4;
}

export function previousFamilyWizardStep(step: number, adminCreated: boolean): number {
  if (adminCreated) return Math.max(step - 1, 0);
  if (step >= 4) return 2;
  return 0;
}

export function isValidBelt(belt: string): boolean {
  return (BELTS as readonly string[]).includes(belt);
}

export function isValidDegrees(degrees: number): boolean {
  return Number.isInteger(degrees) && degrees >= 0 && degrees <= MAX_BELT_DEGREES;
}

export function validatePractitionerSports(input: {
  belt: string;
  degrees?: number | null;
  trainingDays: number;
  label?: string;
  requireFrequency?: boolean;
}): string | null {
  const label = input.label ?? "praticante";
  if (!isValidBelt(input.belt)) {
    return `Informe a faixa atual de cada ${label}.`;
  }
  // Public signup collects belt only; degrees default to 0 for DB safety.
  const degrees = input.degrees == null ? 0 : input.degrees;
  if (!isValidDegrees(degrees)) {
    return `Quantidade de graus inválida (0 a ${MAX_BELT_DEGREES}).`;
  }
  if (input.requireFrequency !== false && (input.trainingDays < 1 || input.trainingDays > 7)) {
    return `Frequência semanal de cada ${label} deve ser entre 1 e 7.`;
  }
  return null;
}

/**
 * Contagem oficial de praticantes cobertos pelo pacote familiar:
 * (responsável se treina ? 1 : 0) + integrantes no wizard.
 * Não inclui responsável que não treina.
 */
export function validateFamilyPractitionerCount(
  responsibleTrains: boolean,
  membersCount: number,
  expectedCovered: number,
): string | null {
  if (![1, 2, 3].includes(expectedCovered)) {
    return "Modelo familiar inválido.";
  }
  const actual = countFamilyPractitioners(responsibleTrains, membersCount);
  if (actual !== expectedCovered) {
    return `O Plano Familiar ${expectedCovered} cobre exatamente ${expectedCovered} praticante(s). Agora: ${actual}.`;
  }
  return null;
}

export function validateFamilyWizardMembers(
  members: FamilyWizardMemberDraft[],
  options?: {
    responsibleTrains?: boolean | null;
    financialResponsibleName?: string | null;
    expectedPractitionerCount?: number | null;
    requireFrequency?: boolean;
    requireImageConsent?: boolean;
    /** Cadastro público: cada menor informa o próprio responsável legal (nome completo obrigatório). */
    requireOwnGuardian?: boolean;
  },
): { ok: true } | { ok: false; error: string } {
  const responsibleTrains = options?.responsibleTrains === true;
  const expected = options?.expectedPractitionerCount ?? null;
  const allowsEmptyMembers = expected === 1 && responsibleTrains;

  if (!members.length && !allowsEmptyMembers) {
    return {
      ok: false,
      error: responsibleTrains
        ? "Adicione ao menos um integrante além do responsável."
        : "Adicione ao menos um integrante que treina (o responsável não treina).",
    };
  }

  const holder = String(options?.financialResponsibleName ?? "").trim();
  const linked = new Set<string>();
  for (const m of members) {
    if (m.mode === "link") {
      if (!m.existingStudentId) {
        return { ok: false, error: "Selecione o aluno existente para vincular." };
      }
      if (linked.has(m.existingStudentId)) {
        return { ok: false, error: "Não vincule o mesmo aluno duas vezes." };
      }
      linked.add(m.existingStudentId);
      const sports = validatePractitionerSports({
        belt: m.belt || "Branca",
        degrees: 0,
        trainingDays: m.trainingDays,
        label: "integrante vinculado",
        requireFrequency: options?.requireFrequency,
      });
      if (sports) return { ok: false, error: sports };
      continue;
    }

    if (m.fullName.trim().length < 3) {
      return { ok: false, error: "Informe o nome completo de cada integrante." };
    }
    if (!m.birthDate) {
      return { ok: false, error: "Informe a data de nascimento de cada integrante." };
    }
    // Admin: minors inherit legal guardian from family holder. Público: cada menor informa o seu.
    const ownGuardian = options?.requireOwnGuardian === true;
    const birthError = validateStudentBirthFields({
      birthDate: m.birthDate,
      guardianName: isMinor(m.birthDate)
        ? ownGuardian ? m.guardianName : holder || m.guardianName
        : m.guardianName,
    });
    if (birthError) {
      if (ownGuardian && isMinor(m.birthDate)) {
        return { ok: false, error: `${m.fullName.trim()}: informe o nome completo do responsável legal.` };
      }
      if (isMinor(m.birthDate) && !holder) {
        return {
          ok: false,
          error: "Informe o nome do responsável financeiro antes de adicionar menores.",
        };
      }
      return { ok: false, error: birthError };
    }

    if (!m.relationship.trim()) {
      return { ok: false, error: "Informe o parentesco de cada integrante." };
    }

    const sports = validatePractitionerSports({
      belt: m.belt,
      degrees: 0,
      trainingDays: m.trainingDays,
      label: "integrante",
      requireFrequency: options?.requireFrequency,
    });
    if (sports) return { ok: false, error: sports };

    if (options?.requireImageConsent) {
      const consent = m.imageConsent;
      const minor = isMinor(m.birthDate);
      const consentError = validateConsentSubmission({
        birthDate: m.birthDate,
        readConfirmed: consent?.readConfirmed === true,
        decision: consent?.decision ?? "",
        termVersion: IMAGE_CONSENT_VERSION,
        actorRole: minor ? "responsavel" : "aluno",
        legalAuthorityConfirmed: consent?.legalAuthorityConfirmed === true,
      });
      if (consentError) return { ok: false, error: `${m.fullName.trim()}: ${consentError}` };
    }
  }

  if (expected != null) {
    const countError = validateFamilyPractitionerCount(
      responsibleTrains,
      members.length,
      expected,
    );
    if (countError) return { ok: false, error: countError };
  }

  return { ok: true };
}

export function buildFamilyWizardMemberPayload(
  members: FamilyWizardMemberDraft[],
  financialResponsibleName?: string | null,
  options?: { ownGuardian?: boolean },
) {
  const holder = String(financialResponsibleName ?? "").trim();
  return members.map((m): {
    existing_student_id?: string;
    full_name?: string;
    birth_date?: string;
    belt?: string;
    degrees: number;
    training_days: number | null;
    relationship: string;
    guardian_name: string | null;
    notes: string | null;
    image_consent?: {
      read_confirmed: boolean;
      decision: string;
      term_version: string;
      actor_name: string;
      actor_role: string;
      relationship: string | null;
      document: string | null;
      contact: string | null;
      legal_authority_confirmed: boolean;
    };
  } => {
    if (m.mode === "link" && m.existingStudentId) {
      return {
        existing_student_id: m.existingStudentId,
        full_name: m.fullName.trim() || undefined,
        training_days: m.trainingDays,
        belt: m.belt || undefined,
        degrees: 0,
        relationship: m.relationship.trim() || "integrante",
        guardian_name: null,
        notes: m.notes.trim() || null,
      };
    }
    const minor = isMinor(m.birthDate);
    const consent = m.imageConsent;
    const guardianName = minor
      ? options?.ownGuardian
        ? m.guardianName.trim() || null
        : consent?.actorName.trim() || holder || null
      : null;
    return {
      full_name: m.fullName.trim(),
      birth_date: m.birthDate,
      belt: m.belt,
      degrees: 0,
      training_days: m.trainingDays,
      relationship: m.relationship.trim() || "integrante",
      guardian_name: guardianName,
      notes: m.notes.trim() || null,
      ...(consent?.decision
        ? {
            image_consent: {
              read_confirmed: consent.readConfirmed,
              decision: consent.decision,
              term_version: IMAGE_CONSENT_VERSION,
              actor_name: minor
                ? options?.ownGuardian ? m.guardianName.trim() : consent.actorName.trim()
                : m.fullName.trim(),
              actor_role: minor ? "responsavel" : "aluno",
              relationship: options?.ownGuardian
                ? (minor ? "responsável legal" : null)
                : consent.relationship.trim() || null,
              document: options?.ownGuardian ? null : consent.document || null,
              contact: consent.contact.trim() || null,
              legal_authority_confirmed: minor ? consent.legalAuthorityConfirmed : false,
            },
          }
        : {}),
    };
  });
}

/** Reference-only share; never used for revenue multiplication. */
export function familyPerMemberShare(total: number, memberCount: number): number | null {
  if (!memberCount || memberCount < 1 || !Number.isFinite(total)) return null;
  return Math.round((total / memberCount) * 100) / 100;
}

export function countFamilyPractitioners(
  responsibleTrains: boolean,
  membersCount: number,
): number {
  return (responsibleTrains ? 1 : 0) + membersCount;
}

export function formatBeltDegreesLabel(belt: string, degrees?: number | null): string {
  // Public flows show belt only; degrees remain for ADM/history displays when provided.
  if (degrees == null) return belt;
  const d = Number.isFinite(degrees) ? degrees : 0;
  return `${belt}, ${d} ${d === 1 ? "grau" : "graus"}`;
}

export function formatBeltOnlyLabel(belt: string): string {
  return belt || "Branca";
}
