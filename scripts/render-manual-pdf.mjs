import fs from "node:fs";

const winAnsi = {
  á: "\\341", à: "\\340", â: "\\342", ã: "\\343",
  é: "\\351", ê: "\\352", í: "\\355",
  ó: "\\363", ô: "\\364", õ: "\\365", ú: "\\372", ç: "\\347",
  Á: "\\301", Â: "\\302", Ã: "\\303", É: "\\311", Ê: "\\312",
  Í: "\\315", Ó: "\\323", Ô: "\\324", Õ: "\\325", Ú: "\\332", Ç: "\\307",
  "—": "-", "–": "-", "“": "\"", "”": "\"", "’": "'",
};

function encode(text) {
  return text
    .replace(/[\\()]/g, (char) => `\\${char}`)
    .replace(/[^\n]/g, (char) => winAnsi[char] ?? char);
}

function pagesFrom(markdown) {
  const lines = markdown.replace(/\r/g, "").split("\n").flatMap((line) => {
    const clean = line.replace(/^#{1,6}\s/, "").replace(/`/g, "");
    if (!clean) return [""];
    const parts = [];
    let rest = clean;
    while (rest.length > 90) {
      parts.push(rest.slice(0, 90));
      rest = rest.slice(90);
    }
    parts.push(rest);
    return parts;
  });
  const pages = [];
  for (let index = 0; index < lines.length; index += 46) {
    pages.push(lines.slice(index, index + 46));
  }
  return pages.length ? pages : [[""]];
}

function buildPdf(markdown) {
  const pages = pagesFrom(markdown);
  const objects = [];
  const pageIds = [];
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push("");
  const fontId = 3;
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  pages.forEach((lines, pageIndex) => {
    const contentId = 4 + pageIndex * 2;
    const pageId = contentId + 1;
    pageIds.push(pageId);
    const commands = ["BT", "/F1 11 Tf", "50 800 Td", "14 TL"];
    lines.forEach((line, lineIndex) => {
      if (lineIndex === 0) commands.push(`(${encode(line)}) Tj`);
      else commands.push(`T* (${encode(line)}) Tj`);
    });
    commands.push("ET");
    const stream = commands.join("\n");
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`,
    );
  });
  objects[1] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] >>`;
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  offsets.slice(1).forEach((offset) => {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
}

const [source, target] = process.argv.slice(2);
if (!source || !target) {
  console.error("Uso: node scripts/render-manual-pdf.mjs origem.md destino.pdf");
  process.exit(1);
}
fs.writeFileSync(target, buildPdf(fs.readFileSync(source, "utf8")));
console.log(target);
