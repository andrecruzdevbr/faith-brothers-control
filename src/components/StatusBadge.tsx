import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { STATUS_BADGE_BASE, statusToneClass, statusToneFor, type StatusTone } from "@/lib/status-tones";

type Props = {
  /** Texto exibido; também define o tom quando `tone` não é informado. */
  label: string;
  tone?: StatusTone;
  title?: string;
  className?: string;
  children?: ReactNode;
};

/**
 * Indicador de situação legível: texto claro sobre fundo escuro da mesma família de cor.
 * Quebra apenas entre palavras (nunca no meio); nas listas largas usa `whitespace-nowrap`.
 */
export function StatusBadge({ label, tone, title, className, children }: Props) {
  const resolved = tone ?? statusToneFor(label);
  return (
    <span
      title={title}
      data-tone={resolved}
      className={cn(STATUS_BADGE_BASE, "[overflow-wrap:normal] [word-break:normal]", statusToneClass(resolved), className)}
    >
      {children ?? label}
    </span>
  );
}
