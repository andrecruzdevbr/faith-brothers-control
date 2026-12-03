import type { ConsentDisplayStatus } from "@/lib/image-consent";

export type ConsentReceiptInput = {
  consentId: string;
  studentName: string;
  guardianName?: string | null;
  relationship?: string | null;
  decisionLabel: string;
  displayStatus: ConsentDisplayStatus;
  termTitle: string;
  termBody: string;
  termVersion: string;
  recordedAt: string;
  verificationLabel: string;
  integrityId: string;
};

function winAnsi(text: string): string {
  const map: Record<string, string> = {
    "á": "\\341", "à": "\\340", "â": "\\342", "ã": "\\343",
    "é": "\\351", "ê": "\\352",
    "í": "\\355",
    "ó": "\\363", "ô": "\\364", "õ": "\\365",
    "ú": "\\372",
    "ç": "\\347",
    "Á": "\\301", "À": "\\300", "Â": "\\302", "Ã": "\\303",
    "É": "\\311", "Ê": "\\312",
    "Í": "\\315",
    "Ó": "\\323", "Ô": "\\324", "Õ": "\\325",
    "Ú": "\\332",
    "Ç": "\\307",
    "º": "\\272", "ª": "\\252",
    "—": "-", "–": "-",
  };
  let out = "";
  for (const char of text) {
    if (char === "\\") out += "\\\\";
    else if (char === "(") out += "\\(";
    else if (char === ")") out += "\\)";
    else if (map[char]) out += map[char];
    else if (char.charCodeAt(0) < 32 || char.charCodeAt(0) > 126) out += "?";
    else out += char;
  }
  return out;
}

function wrap(text: string, width = 92): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (next.length > width) {
        if (current) lines.push(current);
        current = word;
      } else {
        current = next;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

/** Comprovante PDF simples. O identificador de integridade não é certificado digital. */
export function buildConsentPdf(input: ConsentReceiptInput): Uint8Array {
  const lines = [
    "FAITH BROTHERS",
    "Comprovante de manifestacao de uso de imagem",
    "",
    "Este documento reproduz a decisao registrada. Nao e assinatura digital certificada.",
    "",
    `Identificador: ${input.consentId}`,
    `Aluno: ${input.studentName}`,
    input.guardianName ? `Responsavel legal: ${input.guardianName}` : "",
    input.relationship ? `Vinculo: ${input.relationship}` : "",
    `Decisao registrada: ${input.decisionLabel}`,
    `Situacao: ${input.displayStatus}`,
    `Verificacao: ${input.verificationLabel}`,
    `Versao do termo: ${input.termVersion}`,
    `Data e horario (registro): ${input.recordedAt}`,
    `Identificador de integridade: ${input.integrityId}`,
    "",
    input.termTitle,
    ...wrap(input.termBody),
  ].filter((line) => line !== undefined);

  const commands: string[] = ["BT", "/F1 11 Tf", "48 800 Td", "14 TL"];
  let used = 0;
  for (const line of lines) {
    if (used > 48) break;
    commands.push(`(${winAnsi(line)}) '`);
    used += 1;
  }
  commands.push("ET");
  const stream = `${commands.join("\n")}\n`;

  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Count 1 /Kids [3 0 R] >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
    `4 0 obj << /Length ${stream.length} >> stream\n${stream}endstream endobj\n`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> endobj\n",
  ];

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
