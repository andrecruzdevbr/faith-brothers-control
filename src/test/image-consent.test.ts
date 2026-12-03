import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildConsentPdf } from "@/lib/consent-pdf";
import {
  ADULT_IMAGE_CONSENT_BODY,
  buildStoredConsentFromRows,
  consentBlocksEnrollment,
  consentDisplayStatus,
  currentConsentRow,
  consentSummary,
  imageConsentTerm,
  sha256Hex,
  validateConsentSubmission,
} from "@/lib/image-consent";

const baseConsent = {
  id: "consent-1",
  decision: "autorizado" as const,
  actorRole: "aluno" as const,
  verificationStatus: "autenticado" as const,
  createdAt: "2026-12-02T12:00:00.000Z",
};

describe("image consent", () => {
  it("requires reading and a decision, while refusal does not block enrollment", () => {
    expect(validateConsentSubmission({
      birthDate: "2000-01-01",
      readConfirmed: false,
      decision: "autorizado",
      termVersion: "2026-12-02-minuta-1",
      actorRole: "aluno",
    })).toMatch(/leu/i);
    expect(validateConsentSubmission({
      birthDate: "2000-01-01",
      readConfirmed: true,
      decision: "",
      termVersion: "2026-12-02-minuta-1",
      actorRole: "aluno",
    })).toMatch(/autoriza/i);
    expect(validateConsentSubmission({
      birthDate: "2000-01-01",
      readConfirmed: true,
      decision: "nao_autorizado",
      termVersion: "2026-12-02-minuta-1",
      actorRole: "aluno",
    })).toBeNull();
    expect(consentBlocksEnrollment("nao_autorizado")).toBe(false);
  });

  it("blocks a minor from replacing the guardian decision", () => {
    expect(validateConsentSubmission({
      birthDate: "2015-05-01",
      readConfirmed: true,
      decision: "autorizado",
      termVersion: "2026-12-02-minuta-1",
      actorRole: "aluno",
      today: "2026-12-02",
    })).toMatch(/responsável/i);
    expect(validateConsentSubmission({
      birthDate: "2015-05-01",
      readConfirmed: true,
      decision: "nao_autorizado",
      termVersion: "2026-12-02-minuta-1",
      actorRole: "responsavel",
      actorName: "Maria Souza",
      relationship: "mãe",
      legalAuthorityConfirmed: true,
      today: "2026-12-02",
    })).toBeNull();
    expect(imageConsentTerm("2015-05-01", "2026-12-02").type).toBe("menor");
  });

  it("does not convert a guardian decision into an adult authorization", () => {
    const status = consentDisplayStatus({
      latest: { ...baseConsent, actorRole: "responsavel", verificationStatus: "validado_admin" },
      birthDate: "2008-01-01",
      today: "2026-12-02",
    });
    expect(status.status).toBe("PENDENTE DE VALIDAÇÃO");
  });

  it("keeps history states distinct and does not presume consent", () => {
    expect(consentDisplayStatus({ latest: null }).status).toBe("SEM REGISTRO DE AUTORIZAÇÃO");
    expect(consentDisplayStatus({
      latest: { ...baseConsent, revokedAt: "2026-12-03T00:00:00.000Z" },
      birthDate: "2000-01-01",
    }).status).toBe("REVOGADO");
    expect(consentDisplayStatus({
      latest: { ...baseConsent, verificationStatus: "pendente_validacao" },
      birthDate: "2000-01-01",
    }).status).toBe("PENDENTE DE VALIDAÇÃO");
    const summary = consentSummary([
      { birthDate: "2000-01-01", latest: baseConsent },
      { birthDate: "2014-01-01", latest: null },
    ]);
    expect(summary.autorizado).toBe(1);
    expect(summary.menoresSemAutorizacaoComprovada).toBe(1);
  });

  it("builds a pdf receipt from the stored decision, including a refusal", async () => {
    const hash = await sha256Hex(ADULT_IMAGE_CONSENT_BODY);
    expect(hash).toHaveLength(64);
    const bytes = buildConsentPdf({
      consentId: "consent-1",
      studentName: "Ana Souza",
      decisionLabel: "NÃO AUTORIZO",
      displayStatus: "NÃO AUTORIZADO",
      termTitle: "TERMO",
      termBody: ADULT_IMAGE_CONSENT_BODY,
      termVersion: "2026-12-02-minuta-1",
      recordedAt: "2026-12-02T12:00:00.000Z",
      verificationLabel: "Pendente de validação",
      integrityId: hash,
    });
    const text = new TextDecoder().decode(bytes);
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("/Encoding /WinAnsiEncoding");
    expect(text).toContain("Ana Souza");
    expect(text).toContain(hash);
  });

  it("reproduces the full original term, decision, reading, recorder and hash across pages", async () => {
    const longBody = Array.from({ length: 140 }, (_, i) => `Cláusula ${i + 1}: “texto” integral — ação.`).join("\n");
    const hash = await sha256Hex(longBody);
    const bytes = buildConsentPdf({
      consentId: "consent-2",
      studentName: "Bia Lima",
      studentId: "student-2",
      guardianName: "Carlos Lima",
      relationship: "pai",
      decisionLabel: "AUTORIZO",
      displayStatus: "Registro histórico",
      termTitle: "TERMO",
      termBody: longBody,
      termVersion: "v-test",
      recordedAt: "2026-12-02T12:00:00.000Z",
      verificationLabel: "validado_admin",
      integrityId: hash,
      readConfirmed: true,
      recordedByName: "Carlos Lima",
      recordedByRole: "responsável legal",
      origin: "link_responsavel",
    });
    const text = new TextDecoder().decode(bytes);
    expect(text).toMatch(/\/Type \/Pages \/Count [3-9]/);
    expect(text).toContain("Cl\\341usula 1:");
    expect(text).toContain("Cl\\341usula 140:");
    expect(text).toContain("AUTORIZO");
    expect(text).toContain("CONFIRMADA");
    expect(text).toContain("Carlos Lima");
    expect(text).toContain("student-2");
    expect(text).toContain("consent-2");
    expect(text).toContain(hash);
    expect(text).toContain("hor\\341rio de Bras\\355lia");
  });

  it("offers a PDF per preserved record in the admin panel history", () => {
    const panel = readFileSync(
      resolve(process.cwd(), "src/components/ImageConsentAdminPanel.tsx"),
      "utf8",
    );
    expect(panel).toContain("downloadReceipt(row)");
    expect(panel).toContain("Histórico de manifestações e revogações");
  });

  it("picks the higher recorded sequence when timestamps match", () => {
    const older = { recorded_seq: 1, created_at: "2026-12-02T12:00:00.000Z" };
    const newer = { recorded_seq: 2, created_at: "2026-12-02T12:00:00.000Z" };
    expect(currentConsentRow([older, newer])).toEqual(newer);
    expect(currentConsentRow([newer, older])).toEqual(newer);
  });

  it("orders the live consent status by recorded sequence", () => {
    const sql = readFileSync(
      resolve(process.cwd(), "supabase/migrations/20261202180700_image_consent_recorded_seq.sql"),
      "utf8",
    );
    expect(sql).toContain("ORDER BY recorded_seq DESC");
    expect(sql).toContain("_owner IS NULL OR _owner IS DISTINCT FROM auth.uid()");
  });

  it("invalidates both summary and table page queries after consent actions", () => {
    const panel = readFileSync(
      resolve(process.cwd(), "src/components/ImageConsentAdminPanel.tsx"),
      "utf8",
    );
    expect(panel).toContain('queryKey: ["image-consent-summary"]');
    expect(panel).toContain('queryKey: ["image-consent-page"]');
  });

  it("keeps the consent status function limited to the student, staff, or service role", () => {
    const sql = readFileSync(
      resolve(process.cwd(), "supabase/migrations/20261202180300_restrict_image_consent_status.sql"),
      "utf8",
    );
    expect(sql).toContain("Acesso negado");
    expect(sql).toContain("is_admin_of_academy");
    expect(sql).toContain("service_role");
    expect(sql).toContain("profile_user_id");
  });

  it("derives validado_admin and revogacao from image_consent_events consistently with SQL status", () => {
    const row = {
      id: "c-1",
      decision: "nao_autorizado",
      actor_role: "responsavel",
      verification_status: "pendente_validacao",
      created_at: "2026-12-03T01:00:00Z",
    };
    const validated = buildStoredConsentFromRows(row, [
      { consent_id: "c-1", event_type: "validacao_identidade", created_at: "2026-12-03T01:05:00Z" },
    ]);
    expect(validated?.verificationStatus).toBe("validado_admin");
    expect(consentDisplayStatus({ latest: validated, birthDate: "2014-05-10" }).status).toBe("NÃO AUTORIZADO");

    const revoked = buildStoredConsentFromRows(row, [
      { consent_id: "c-1", event_type: "validacao_identidade", created_at: "2026-12-03T01:05:00Z" },
      { consent_id: "c-1", event_type: "revogacao", created_at: "2026-12-03T01:10:00Z" },
    ]);
    expect(consentDisplayStatus({ latest: revoked, birthDate: "2014-05-10" }).status).toBe("REVOGADO");
  });
});
