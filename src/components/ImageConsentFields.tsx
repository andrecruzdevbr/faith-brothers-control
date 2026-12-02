import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  IMAGE_CONSENT_LEGAL_NOTICE,
  imageConsentTerm,
  type ImageConsentActorRole,
  type ImageConsentDecision,
} from "@/lib/image-consent";
import { isMinor } from "@/lib/student-age";

export type ImageConsentFormValue = {
  readConfirmed: boolean;
  decision: ImageConsentDecision | "";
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

export function ImageConsentFields({ birthDate, value, onChange, error }: Props) {
  const minor = Boolean(birthDate) && isMinor(birthDate);
  const term = birthDate ? imageConsentTerm(birthDate) : imageConsentTerm("2000-01-01");
  const actorRole: ImageConsentActorRole = minor ? "responsavel" : "aluno";

  return (
    <section className="space-y-4 rounded-2xl border border-border p-4" aria-labelledby="image-consent-heading">
      <div className="space-y-1">
        <h2 id="image-consent-heading" className="text-sm font-semibold tracking-wide">
          TERMO DE AUTORIZAÇÃO DE USO DE IMAGEM
        </h2>
        <p className="text-xs text-muted-foreground">{IMAGE_CONSENT_LEGAL_NOTICE}</p>
        <p className="text-xs text-muted-foreground">
          {minor
            ? "Aluno menor de 18 anos: a decisão é do pai, da mãe ou do responsável legal."
            : "Aluno adulto: a decisão é pessoal."}{" "}
          Papel de quem manifesta: {actorRole === "responsavel" ? "responsável legal" : "próprio aluno"}.
        </p>
      </div>

      <div
        tabIndex={0}
        role="region"
        aria-label="Texto do termo de autorização de imagem"
        className="max-h-64 overflow-y-auto rounded-xl border border-border bg-secondary/30 p-3 text-sm leading-relaxed whitespace-pre-wrap"
      >
        <p className="font-medium">{term.title}</p>
        <p className="mt-2">{term.body}</p>
      </div>

      <label className="flex min-h-11 items-start gap-3 text-sm">
        <Checkbox
          checked={value.readConfirmed}
          onCheckedChange={(checked) => onChange({ ...value, readConfirmed: checked === true })}
          aria-label="Declaro que li e compreendi o Termo de Autorização de Uso de Imagem."
          className="mt-1 h-5 w-5"
        />
        <span>Declaro que li e compreendi o Termo de Autorização de Uso de Imagem.</span>
      </label>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Decisão sobre o uso de imagem</legend>
        <RadioGroup
          value={value.decision}
          onValueChange={(decision) =>
            onChange({ ...value, decision: decision as ImageConsentDecision })
          }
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
        <p className="text-xs text-muted-foreground">
          A autorização é facultativa. A recusa não impede inscrição, aprovação, matrícula ou participação.
        </p>
      </fieldset>

      {minor ? (
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="consent-actor-name">Nome completo do responsável</Label>
            <Input
              id="consent-actor-name"
              value={value.actorName}
              onChange={(event) => onChange({ ...value, actorName: event.target.value })}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="consent-relationship">Vínculo com o menor</Label>
              <Input
                id="consent-relationship"
                placeholder="Pai, mãe ou responsável legal"
                value={value.relationship}
                onChange={(event) => onChange({ ...value, relationship: event.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="consent-document">CPF do responsável</Label>
              <Input
                id="consent-document"
                inputMode="numeric"
                value={value.document}
                onChange={(event) =>
                  onChange({ ...value, document: event.target.value.replace(/\D/g, "").slice(0, 11) })
                }
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="consent-contact">Contato do responsável</Label>
            <Input
              id="consent-contact"
              value={value.contact}
              onChange={(event) => onChange({ ...value, contact: event.target.value })}
            />
          </div>
          <label className="flex min-h-11 items-start gap-3 text-sm">
            <Checkbox
              checked={value.legalAuthorityConfirmed}
              onCheckedChange={(checked) =>
                onChange({ ...value, legalAuthorityConfirmed: checked === true })
              }
              className="mt-1 h-5 w-5"
            />
            <span>
              Declaro que sou pai, mãe ou responsável legal pelo menor identificado neste cadastro e possuo autoridade para manifestar esta decisão.
            </span>
          </label>
          <p className="text-xs text-muted-foreground">
            Uma declaração isolada não comprova identidade. Sem autenticação adicional do responsável, a situação fica pendente de validação.
          </p>
        </div>
      ) : null}

      {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
    </section>
  );
}
