import { getAgeYears, isMinor } from "@/lib/student-age";

/** Minuta versionada. A publicação definitiva depende de revisão jurídica. */
export const IMAGE_CONSENT_VERSION = "2026-12-02-minuta-1";

export const IMAGE_CONSENT_LEGAL_NOTICE =
  "Este texto é uma minuta pendente de revisão jurídica. O registro eletrônico comprova a manifestação sobre esta versão, com data gerada pelo servidor e identificador de integridade. Não é assinatura digital certificada e não representa garantia contra discussão judicial.";

export const ADULT_IMAGE_CONSENT_TITLE = "TERMO DE AUTORIZAÇÃO DE USO DE IMAGEM — FAITH BROTHERS";

export const ADULT_IMAGE_CONSENT_BODY = `Declaro que fui informado sobre a possibilidade de registro de fotografias e vídeos durante aulas, treinamentos, graduações, competições e eventos relacionados à academia Faith Brothers.

Caso manifeste minha autorização, permito a utilização da minha imagem para divulgação institucional das atividades da academia em seu site, redes sociais oficiais e materiais institucionais, respeitando minha honra, dignidade, privacidade e integridade.

A autorização não permite a utilização da minha imagem para finalidades diferentes das informadas, situações constrangedoras, discriminatórias ou que possam prejudicar minha reputação.

Estou ciente de que esta autorização é facultativa e de que sua recusa não impede minha inscrição ou participação nas atividades da academia.

Poderei revogar minha autorização a qualquer momento, gratuitamente, mediante solicitação à administração da academia, que deverá interromper novos usos e tratar os conteúdos anteriormente publicados conforme a legislação aplicável.

Minha decisão será registrada eletronicamente, juntamente com a data, a versão do termo e as informações necessárias à comprovação da manifestação de vontade.`;

export const MINOR_IMAGE_CONSENT_TITLE =
  "TERMO DE AUTORIZAÇÃO DE USO DE IMAGEM DE MENOR DE IDADE — FAITH BROTHERS";

export const MINOR_IMAGE_CONSENT_BODY = `Na qualidade de pai, mãe ou responsável legal pelo aluno menor de idade identificado neste cadastro, declaro que fui informado sobre a possibilidade de registro de fotografias e vídeos durante aulas, treinamentos, graduações, competições e eventos relacionados à academia Faith Brothers.

Caso manifeste minha autorização, permito a utilização da imagem do menor para divulgação institucional das atividades da academia em seu site, redes sociais oficiais e materiais institucionais.

A utilização deverá respeitar o melhor interesse do menor, sua dignidade, privacidade, segurança e integridade, observando a legislação brasileira aplicável.

Não será permitida a utilização da imagem em situações constrangedoras, discriminatórias, inadequadas ou que possam colocar sua segurança em risco.

Estou ciente de que esta autorização é facultativa e de que sua recusa não impede a inscrição ou participação do menor nas atividades da academia.

Poderei revogar esta autorização a qualquer momento, gratuitamente, mediante solicitação à administração da academia.

Declaro que possuo autoridade legal para manifestar esta decisão em relação ao menor identificado neste cadastro.

Minha decisão será registrada eletronicamente, juntamente com as informações necessárias à sua comprovação.`;

export type ImageConsentDecision = "autorizado" | "nao_autorizado";
export type ImageConsentActorRole = "aluno" | "responsavel";
export type ImageConsentVerification = "pendente_validacao" | "autenticado" | "validado_admin";

export type ConsentDisplayStatus =
  | "AUTORIZADO"
  | "NÃO AUTORIZADO"
  | "REVOGADO"
  | "PENDENTE DE VALIDAÇÃO"
  | "SEM REGISTRO DE AUTORIZAÇÃO";

export function imageConsentTerm(birthDate: string, today?: string | Date) {
  const minor = isMinor(birthDate, today);
  return {
    type: minor ? ("menor" as const) : ("adulto" as const),
    version: IMAGE_CONSENT_VERSION,
    title: minor ? MINOR_IMAGE_CONSENT_TITLE : ADULT_IMAGE_CONSENT_TITLE,
    body: minor ? MINOR_IMAGE_CONSENT_BODY : ADULT_IMAGE_CONSENT_BODY,
    legalReviewStatus: "minuta_pendente_revisao_juridica" as const,
  };
}

const CONSENT_STATUS_CLASS: Record<ConsentDisplayStatus, string> = {
  AUTORIZADO: "bg-emerald-500/15 text-emerald-800",
  "NÃO AUTORIZADO": "bg-red-500/15 text-red-800",
  REVOGADO: "bg-orange-500/15 text-orange-800",
  "PENDENTE DE VALIDAÇÃO": "bg-amber-400/25 text-amber-900",
  "SEM REGISTRO DE AUTORIZAÇÃO": "bg-muted text-muted-foreground",
};

export function consentStatusClass(status: string) {
  return CONSENT_STATUS_CLASS[status as ConsentDisplayStatus] ?? CONSENT_STATUS_CLASS["SEM REGISTRO DE AUTORIZAÇÃO"];
}

export function consentBlocksEnrollment(_decision: ImageConsentDecision | null | undefined): false {
  return false;
}

export type ConsentSubmissionInput = {
  birthDate: string;
  readConfirmed: boolean;
  decision: string | null | undefined;
  termVersion: string;
  actorRole: ImageConsentActorRole | null | undefined;
  actorName?: string | null;
  relationship?: string | null;
  legalAuthorityConfirmed?: boolean;
  today?: string | Date;
};

export function validateConsentSubmission(input: ConsentSubmissionInput): string | null {
  if (!input.readConfirmed) {
    return "Confirme que leu e compreendeu o Termo de Autorização de Uso de Imagem.";
  }
  if (input.decision !== "autorizado" && input.decision !== "nao_autorizado") {
    return "Registre se autoriza ou não autoriza o uso de imagem.";
  }
  if (input.termVersion !== IMAGE_CONSENT_VERSION) {
    return "A versão do termo não confere com a minuta apresentada.";
  }
  const minor = isMinor(input.birthDate, input.today);
  if (minor) {
    if (input.actorRole !== "responsavel") {
      return "A decisão referente a menor de idade deve ser manifestada pelo responsável legal.";
    }
    if (!input.legalAuthorityConfirmed) {
      return "O responsável legal precisa declarar sua autoridade para esta decisão.";
    }
    if (!input.actorName || input.actorName.trim().length < 3) {
      return "Informe o nome completo de quem manifesta a decisão.";
    }
    if (!input.relationship || input.relationship.trim().length < 2) {
      return "Informe o vínculo com o menor.";
    }
    return null;
  }
  if (input.actorRole !== "aluno") {
    return "O aluno adulto registra a própria decisão.";
  }
  return null;
}

export type StoredConsent = {
  id: string;
  decision: ImageConsentDecision;
  actorRole: ImageConsentActorRole;
  verificationStatus: ImageConsentVerification;
  createdAt: string;
  revokedAt?: string | null;
  validatedAt?: string | null;
};

export function buildStoredConsentFromRows(
  latest: {
    id: string;
    decision: string;
    actor_role: string;
    verification_status: string;
    created_at: string;
  } | null | undefined,
  events: ReadonlyArray<{
    consent_id?: string | null;
    event_type: string;
    created_at: string;
  }>,
): StoredConsent | null {
  if (!latest) return null;
  const revokedAt =
    events.find((event) => event.consent_id === latest.id && event.event_type === "revogacao")?.created_at ?? null;
  const validatedAt =
    events.find((event) => event.consent_id === latest.id && event.event_type === "validacao_identidade")?.created_at ?? null;
  const verificationStatus: ImageConsentVerification =
    latest.verification_status === "autenticado" || latest.verification_status === "validado_admin"
      ? latest.verification_status
      : validatedAt
        ? "validado_admin"
        : "pendente_validacao";
  return {
    id: latest.id,
    decision: latest.decision === "autorizado" ? "autorizado" : "nao_autorizado",
    actorRole: latest.actor_role === "responsavel" ? "responsavel" : "aluno",
    verificationStatus,
    createdAt: latest.created_at,
    revokedAt,
    validatedAt,
  };
}

export function currentConsentRow<T extends { recorded_seq?: number | string | null }>(rows: readonly T[]): T | null {
  if (rows.length === 0) return null;
  return [...rows].sort((left, right) => {
    const leftSeq = left.recorded_seq == null || left.recorded_seq === "" ? null : Number(left.recorded_seq);
    const rightSeq = right.recorded_seq == null || right.recorded_seq === "" ? null : Number(right.recorded_seq);
    if (leftSeq != null && rightSeq != null && leftSeq !== rightSeq) return rightSeq - leftSeq;
    return 0;
  })[0];
}

export function consentDisplayStatus(input: {
  latest: StoredConsent | null;
  birthDate?: string | null;
  today?: string | Date;
}): { status: ConsentDisplayStatus; conservativeReason?: string } {
  const latest = input.latest;
  if (!latest) return { status: "SEM REGISTRO DE AUTORIZAÇÃO" };
  if (latest.revokedAt) return { status: "REVOGADO" };

  const age = input.birthDate ? getAgeYears(input.birthDate, input.today) : null;
  if (age !== null && age >= 18 && latest.actorRole === "responsavel") {
    return {
      status: "PENDENTE DE VALIDAÇÃO",
      conservativeReason: "O aluno completou 18 anos. A manifestação do responsável não se converte em autorização do adulto.",
    };
  }

  const verified = latest.verificationStatus === "validado_admin"
    || latest.verificationStatus === "autenticado"
    || Boolean(latest.validatedAt);
  if (!verified) {
    return { status: "PENDENTE DE VALIDAÇÃO" };
  }
  if (latest.decision === "autorizado") return { status: "AUTORIZADO" };
  return { status: "NÃO AUTORIZADO" };
}

export function consentSummary(rows: Array<{ birthDate?: string | null; latest: StoredConsent | null }>) {
  const summary = {
    total: rows.length,
    autorizado: 0,
    semAutorizacao: 0,
    revogado: 0,
    pendente: 0,
    menores: 0,
    menoresSemAutorizacaoComprovada: 0,
  };
  for (const row of rows) {
    const age = row.birthDate ? getAgeYears(row.birthDate) : null;
    const minor = age !== null && age < 18;
    if (minor) summary.menores += 1;
    const display = consentDisplayStatus({ latest: row.latest, birthDate: row.birthDate });
    if (display.status === "AUTORIZADO") summary.autorizado += 1;
    if (display.status === "NÃO AUTORIZADO" || display.status === "SEM REGISTRO DE AUTORIZAÇÃO") {
      summary.semAutorizacao += 1;
    }
    if (display.status === "REVOGADO") summary.revogado += 1;
    if (display.status === "PENDENTE DE VALIDAÇÃO") summary.pendente += 1;
    if (minor && display.status !== "AUTORIZADO") summary.menoresSemAutorizacaoComprovada += 1;
  }
  return summary;
}

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function resolveConsentOriginVerification(input: {
  origin: "inscricao_publica" | "area_aluno" | "link_responsavel" | "solicitacao_admin";
  minor: boolean;
  authenticatedAsAdultStudent: boolean;
}): ImageConsentVerification {
  if (!input.minor && input.origin === "area_aluno" && input.authenticatedAsAdultStudent) {
    return "autenticado";
  }
  return "pendente_validacao";
}
