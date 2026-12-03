import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildFamilyWizardMemberPayload,
  createEmptyMemberDraft,
  validateFamilyWizardMembers,
} from "@/lib/family-wizard";
import { emptyImageConsentForm } from "@/components/ImageConsentFields";
import { IMAGE_CONSENT_VERSION, validateConsentSubmission } from "@/lib/image-consent";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

const REMOVED_TEXTS = [
  "Plano, frequência, vigência e pagamento não são escolhidos",
  "minuta pendente de revisão jurídica",
  "Aluno adulto: a decisão é pessoal",
  "Aluno menor de 18 anos: a decisão é do pai",
  "Papel de quem manifesta",
  "serão definidos pela administração depois do cadastro",
  "Frequência, vigência, valor e pagamento não são escolhidos",
];

const PUBLIC_UI = [
  "src/pages/Cadastro.tsx",
  "src/components/ImageConsentFields.tsx",
  "src/components/family/FamilyRegistrationWizard.tsx",
];

const minorMember = (name: string, guardianName: string, consent = true) => ({
  ...createEmptyMemberDraft(3),
  mode: "new" as const,
  key: name,
  fullName: name,
  birthDate: "2015-05-10",
  relationship: "filho",
  guardianName,
  imageConsent: consent
    ? { ...emptyImageConsentForm(), readConfirmed: true, decision: "nao_autorizado" as const, legalAuthorityConfirmed: true }
    : undefined,
});

describe("public registration standardization", () => {
  it("removes the helper texts and academy selector from every public flow", () => {
    for (const file of PUBLIC_UI) {
      const source = read(file);
      for (const text of REMOVED_TEXTS) expect(source, `${file}: ${text}`).not.toContain(text);
    }
    expect(read("src/pages/Cadastro.tsx")).not.toContain("Selecione a academia");
    expect(read("src/pages/Cadastro.tsx")).not.toContain("<FormLabel>Academia</FormLabel>");
    // Only the admin-created family flow may keep an academy chooser (locked, disabled).
    expect(read("src/components/family/FamilyRegistrationWizard.tsx")).not.toMatch(/\{!adminCreated \? \(\s*<div className="space-y-1.5">\s*<Label>Academia/);
  });

  it("keeps title, full term, reading confirmation and both decisions in the consent section", () => {
    const source = read("src/components/ImageConsentFields.tsx");
    expect(source).toContain("TERMO DE AUTORIZAÇÃO DE USO DE IMAGEM");
    expect(source).toContain("term.body");
    expect(source).toContain("Declaro que li e compreendi o Termo de Autorização de Uso de Imagem.");
    expect(source).toContain("AUTORIZO o uso de imagem.");
    expect(source).toContain("NÃO AUTORIZO o uso de imagem.");
    expect(source).not.toContain("Nome completo do responsável");
  });

  it("only shows the term when collection is enabled and the birth date is known", () => {
    const cadastro = read("src/pages/Cadastro.tsx");
    expect(cadastro).toContain("collection.data === true && !!birthDateWatch");
    expect(cadastro).toContain("Nome completo do responsável legal *");
    // Adults are never asked for guardian data and never send it.
    expect(cadastro).toContain("isMinor(values.birthDate) ? values.guardianName?.trim() || null : null");
  });

  it("does not require guardian name/relationship again in the consent validation", () => {
    expect(
      validateConsentSubmission({
        birthDate: "2015-05-10",
        readConfirmed: true,
        decision: "nao_autorizado",
        termVersion: IMAGE_CONSENT_VERSION,
        actorRole: "responsavel",
        legalAuthorityConfirmed: true,
        today: "2026-12-03",
      }),
    ).toBeNull();
  });

  it("requires each minor family member to have a guardian, with or without consent collection", () => {
    const options = { responsibleTrains: true, financialResponsibleName: "Pai Silva", requireOwnGuardian: true };
    for (const requireImageConsent of [false, true]) {
      const blocked = validateFamilyWizardMembers([minorMember("Filho Um", "", requireImageConsent)], {
        ...options,
        requireImageConsent,
      });
      expect(blocked.ok).toBe(false);
    }
    const ok = validateFamilyWizardMembers([minorMember("Filho Um", "Maria Silva")], { ...options, requireImageConsent: true });
    expect(ok.ok).toBe(true);
  });

  it("reuses the same guardian for several minors and feeds the consent from it", () => {
    const payload = buildFamilyWizardMemberPayload(
      [minorMember("Filho Um", "Maria Silva"), minorMember("Filho Dois", "Maria Silva")],
      "Pai Silva",
      { ownGuardian: true },
    );
    expect(payload.map((p) => p.guardian_name)).toEqual(["Maria Silva", "Maria Silva"]);
    expect(payload.map((p) => p.image_consent?.actor_name)).toEqual(["Maria Silva", "Maria Silva"]);
    expect(payload[0].image_consent?.actor_role).toBe("responsavel");
    expect(payload[0].image_consent?.relationship).toBe("responsável legal");
  });

  it("does not ask or send guardian data for adult members", () => {
    const adult = { ...minorMember("Adulto", "Ignorar"), birthDate: "1990-01-01" };
    const payload = buildFamilyWizardMemberPayload([adult], "Pai Silva", { ownGuardian: true });
    expect(payload[0].guardian_name).toBeNull();
    expect(payload[0].image_consent?.actor_role).toBe("aluno");
  });

  it("validates academy and guardian rules in the backend, independent of consent collection", () => {
    const backend = read("supabase/functions/register-student/index.ts");
    expect(backend).toContain("Cadastro público: o vínculo com a Faith Brothers é automático");
    expect(backend).toContain('if (academyIdEarly && academyIdEarly !== target.id)');
    expect(backend).toContain("Informe o nome completo do responsável legal do aluno menor de idade.");
    expect(backend).toContain("Informe o nome completo do responsável legal de cada integrante menor de idade.");
    // The guardian checks run before and outside the consent-collection branch.
    expect(backend.indexOf("Informe o nome completo do responsável legal do aluno menor")).toBeLessThan(
      backend.indexOf('"image_consent_collection_enabled"'),
    );
  });

  it("keeps Continuar disabled with Carregando... until the academy is identified, with retry on failure", () => {
    const wizard = read("src/components/family/FamilyRegistrationWizard.tsx");
    expect(wizard).toContain("const academyPending = !adminCreated && !academyId;");
    expect(wizard).toContain("disabled={academyPending}");
    expect(wizard).toContain('academyPending && loadingAcademies ? "Carregando..." : "Continuar"');
    expect(wizard).toContain("Tentar novamente");
    expect(wizard).not.toContain('if (!adminCreated && !academyId) return "Selecione a academia.";');
    const cadastro = read("src/pages/Cadastro.tsx");
    expect(cadastro).toContain('loadingAcademies ? "Carregando..." : "Finalizar cadastro"');
    expect(cadastro).toContain("Tentar novamente");
    expect(cadastro).toContain("setAcademyReload");
  });});
