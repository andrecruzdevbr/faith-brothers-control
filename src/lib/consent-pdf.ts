import type { ConsentDisplayStatus } from "@/lib/image-consent";

export type ConsentReceiptInput = {
  consentId: string;
  studentName: string;
  studentId?: string | null;
  guardianName?: string | null;
  relationship?: string | null;
  decisionLabel: string;
  /** Situação atual (registro vigente) ou texto livre para registros históricos. */
  displayStatus: ConsentDisplayStatus | string;
  termTitle: string;
  termBody: string;
  termVersion: string;
  recordedAt: string;
  verificationLabel: string;
  integrityId: string;
  readConfirmed?: boolean;
  recordedByName?: string | null;
  recordedByRole?: string | null;
  origin?: string | null;
};

const SPECIAL: Record<string, string> = {
  "‘": "\\221", "’": "\\222", "“": "\\223", "”": "\\224",
  "•": "\\225", "–": "\\226", "—": "\\227", "…": "\\205",
};

/** Codifica texto para WinAnsi (Latin-1 + pontuação tipográfica comum) em string de PDF. */
function winAnsi(text: string): string {
  let out = "";
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (char === "\\") out += "\\\\";
    else if (char === "(") out += "\\(";
    else if (char === ")") out += "\\)";
    else if (SPECIAL[char]) out += SPECIAL[char];
    else if (code >= 32 && code <= 126) out += char;
    else if (code >= 160 && code <= 255) out += `\\${code.toString(8).padStart(3, "0")}`;
    else out += "?";
  }
  return out;
}

function wrap(text: string, width = 90): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (next.length > width && current) {
        lines.push(current);
        current = word;
      } else {
        current = next;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function formatRecordedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} (horário de Brasília) | UTC ${date.toISOString()}`;
}

const LINES_PER_PAGE = 54;

/**
 * Comprovante PDF reproduzindo o registro histórico original (texto integral, versão, decisão e hash).
 * O identificador de integridade é o SHA-256 do texto do termo; não é certificado digital.
 */
export function buildConsentPdf(input: ConsentReceiptInput): Uint8Array {
  const header = [
    "FAITH BROTHERS",
    "Comprovante de manifestação de uso de imagem",
    "",
    "Este documento reproduz o registro original. Não é assinatura digital certificada.",
    "",
    `Identificador único do registro: ${input.consentId}`,
    `Aluno: ${input.studentName}`,
    input.studentId ? `Identificador do aluno: ${input.studentId}` : null,
    input.guardianName ? `Responsável legal: ${input.guardianName}` : null,
    input.relationship ? `Vínculo: ${input.relationship}` : null,
    input.recordedByName
      ? `Decisão registrada por: ${input.recordedByName}${input.recordedByRole ? ` (${input.recordedByRole})` : ""}`
      : null,
    input.origin ? `Origem do registro: ${input.origin}` : null,
    `DECISÃO EXPRESSA: ${input.decisionLabel}`,
    input.readConfirmed === false
      ? "Leitura do termo: NÃO confirmada"
      : "Leitura do termo: CONFIRMADA pelo declarante",
    `Situação: ${input.displayStatus}`,
    `Verificação: ${input.verificationLabel}`,
    `Versão do documento: ${input.termVersion}`,
    `Data e horário da manifestação: ${formatRecordedAt(input.recordedAt)}`,
    `Hash de integridade (SHA-256 do texto integral do termo): ${input.integrityId}`,
    "",
    input.termTitle,
    "",
  ].filter((line): line is string => line !== null);

  const all = [...header.flatMap((line) => wrap(line, 90)), ...wrap(input.termBody)];
  const pages: string[][] = [];
  for (let i = 0; i < all.length; i += LINES_PER_PAGE) pages.push(all.slice(i, i + LINES_PER_PAGE));
  if (pages.length === 0) pages.push([]);

  const streams = pages.map((lines, index) => {
    const commands: string[] = ["BT", "/F1 10 Tf", "48 800 Td", "13 TL"];
    for (const line of lines) commands.push(`(${winAnsi(line)}) '`);
    commands.push("ET");
    commands.push("BT", "/F1 8 Tf", "48 24 Td", `(${winAnsi(`Registro ${input.consentId} - página ${index + 1} de ${pages.length}`)}) Tj`, "ET");
    return `${commands.join("\n")}\n`;
  });

  // Objetos: 1 catálogo, 2 páginas, 3 fonte, depois (página, conteúdo) por página.
  const pageObjId = (i: number) => 4 + i * 2;
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    `2 0 obj << /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageObjId(i)} 0 R`).join(" ")}] >> endobj\n`,
    "3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> endobj\n",
  ];
  streams.forEach((stream, i) => {
    objects.push(
      `${pageObjId(i)} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${pageObjId(i) + 1} 0 R /Resources << /Font << /F1 3 0 R >> >> >> endobj\n`,
      `${pageObjId(i) + 1} 0 obj << /Length ${stream.length} >> stream\n${stream}endstream endobj\n`,
    );
  });

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const object of objects) {
    offsets.push(pdf.length);
    pdf += object;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  // Todos os caracteres do PDF são ASCII (acentos saem como escapes octais), logo 1 char = 1 byte.
  return new TextEncoder().encode(pdf);
}

export function downloadConsentPdf(filename: string, bytes: Uint8Array) {
  const blob = new Blob([bytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

