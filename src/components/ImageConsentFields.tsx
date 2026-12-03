import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { imageConsentTerm, type ImageConsentDecision } from "@/lib/image-consent";
import { isMinor } from "@/lib/student-age";

export type ImageConsentFormValue = {
  readConfirmed: boolean;
  decision: ImageConsentDecision | "";
  /** Mantidos para compatibilidade com registros e links existentes; não são solicitados no cadastro. */
  actorName: string;
  relationship: string;
  document: string;
  contact: string;
  legalAuthorityConfirmed: boolean;
};

export const emptyImageConsentForm = (): ImageConsentFormValue => ({
  readConfirmed: false,
  decision: "",
  actorName: "",
  relationship: "",
  document: "",
  contact: "",
  legalAuthorityConfirmed: false,
});

type Props = {
  birthDate: string;
  value: ImageConsentFormValue;
  onChange: (value: ImageConsentFormValue) => void;
  error?: string | null;
};

/**
 * Seção de autorização: título, termo integral, confirmação de leitura e decisão.
 * Nome e dados do responsável legal vêm do cadastro e não são pedidos novamente.
 */
export function ImageConsentFields({ birthDate, value, onChange, error }: Props) {
  const minor = Boolean(birthDate) && isMinor(birthDate);
  const term = imageConsentTerm(birthDate || "2000-01-01");

  return (
    <section className="space-y-4 rounded-2xl border border-border p-4" aria-labelledby="image-consent-heading">
      <h2 id="image-consent-heading" className="text-sm font-semibold tracking-wide">
        TERMO DE AUTORIZAÇÃO DE USO DE IMAGEM
      </h2>

      <div
        tabIndex={0}
        role="region"
        aria-label="Texto do termo de autorização de imagem"
        className="max-h-64 overflow-y-auto rounded-xl border border-border bg-secondary/30 p-3 text-sm leading-relaxed whitespace-pre-wrap"
      >
        {term.body}
      </div>

      <label className="flex min-h-11 items-start gap-3 text-sm">
        <Checkbox
          checked={value.readConfirmed}
          onCheckedChange={(checked) =>
            onChange({
              ...value,
              readConfirmed: checked === true,
              // O termo de menor contém a declaração de autoridade do responsável legal.
              legalAuthorityConfirmed: minor ? checked === true : false,
            })
          }
          aria-label="Declaro que li e compreendi o Termo de Autorização de Uso de Imagem."
          className="mt-1 h-5 w-5"
        />
        <span>Declaro que li e compreendi o Termo de Autorização de Uso de Imagem.</span>
      </label>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Decisão sobre o uso de imagem</legend>
        <RadioGroup
          value={value.decision}
          onValueChange={(decision) => onChange({ ...value, decision: decision as ImageConsentDecision })}
          className="gap-2"
        >
          <label className="flex min-h-11 items-center gap-3 rounded-lg border border-border px-3 text-sm">
            <RadioGroupItem value="autorizado" id="consent-yes" className="h-5 w-5" />
            AUTORIZO o uso de imagem.
          </label>
          <label className="flex min-h-11 items-center gap-3 rounded-lg border border-border px-3 text-sm">
            <RadioGroupItem value="nao_autorizado" id="consent-no" className="h-5 w-5" />
            NÃO AUTORIZO o uso de imagem.
          </label>
        </RadioGroup>
      </fieldset>

      {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
    </section>
  );
}
