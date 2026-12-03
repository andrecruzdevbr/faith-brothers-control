/**
 * Tons visuais dos indicadores de situação (autorização de imagem, matrícula,
 * aprovação e pagamento). Cores sólidas escolhidas para contraste WCAG AA
 * (mínimo 4,5:1) sobre o tema escuro, independentemente da transparência do fundo.
 */
export type StatusTone = "pending" | "positive" | "negative" | "neutral";

/** Fonte única das cores: as classes abaixo repetem estes mesmos valores. */
export const STATUS_TONE_COLORS: Record<StatusTone, { background: string; text: string; border: string }> = {
  pending: { background: "#451a03", text: "#fde68a", border: "#b45309" },
  positive: { background: "#052e16", text: "#bbf7d0", border: "#15803d" },
  negative: { background: "#450a0a", text: "#fecaca", border: "#b91c1c" },
  neutral: { background: "#27272a", text: "#e4e4e7", border: "#52525b" },
};

/** Classes completas (o Tailwind precisa ler cada nome por inteiro). */
export const STATUS_TONE_CLASSES: Record<StatusTone, string> = {
  pending: "bg-[#451a03] text-[#fde68a] border-[#b45309]",
  positive: "bg-[#052e16] text-[#bbf7d0] border-[#15803d]",
  negative: "bg-[#450a0a] text-[#fecaca] border-[#b91c1c]",
  neutral: "bg-[#27272a] text-[#e4e4e7] border-[#52525b]",
};

export function statusToneClass(tone: StatusTone): string {
  return STATUS_TONE_CLASSES[tone];
}

/** Base do indicador: não quebra no meio das palavras e acompanha a largura disponível. */
export const STATUS_BADGE_BASE =
  "inline-flex max-w-full items-center rounded-full border px-2.5 py-1 text-xs font-medium leading-snug";

function normalize(label: string): string {
  return label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** Classifica o texto de uma situação em um dos quatro tons. */
export function statusToneFor(label: string | null | undefined): StatusTone {
  const text = normalize(label ?? "");
  if (!text) return "neutral";
  if (
    /(^|\W)(nao autorizado|revogado|rejeitad[oa]|recusad[oa]|atrasad[oa]|vencid[oa]|falhou|falha|indisponivel|expirad[oa]|cancelad[oa])(\W|$)/.test(
      text,
    ) ||
    text.includes("pagamento vencido")
  ) {
    return "negative";
  }
  if (
    /(pendente|aguardando|em analise|vence breve|proximo|a vencer|gerado|enviado)/.test(text)
  ) {
    return "pending";
  }
  if (/^(sem |inativ|nao se aplica|nao informad)/.test(text) || /(^|\W)inativ[oa](\W|$)/.test(text)) {
    return "neutral";
  }
  if (/(^|\W)(autorizado|ativo|ativa|aprovad[oa]|pago|paga|em dia|quitad[oa]|confirmad[oa]|validad[oa])(\W|$)/.test(text)) {
    return "positive";
  }
  return "neutral";
}

/** Razão de contraste WCAG entre duas cores hexadecimais (#rrggbb). */
export function contrastRatio(foreground: string, background: string): number {
  const luminance = (hex: string) => {
    const value = hex.replace("#", "");
    const channels = [0, 2, 4].map((index) => {
      const channel = parseInt(value.slice(index, index + 2), 16) / 255;
      return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const a = luminance(foreground);
  const b = luminance(background);
  const [lighter, darker] = a >= b ? [a, b] : [b, a];
  return (lighter + 0.05) / (darker + 0.05);
}
