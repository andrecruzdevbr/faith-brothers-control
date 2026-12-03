import { useMemo, useState } from "react";
import { useImageConsentCollection } from "@/hooks/useImageConsentCollection";
import { useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ImageConsentFields, emptyImageConsentForm } from "@/components/ImageConsentFields";
import { callEdgeFunction } from "@/lib/api";
import { IMAGE_CONSENT_VERSION, validateConsentSubmission } from "@/lib/image-consent";

export default function AutorizacaoImagem() {
  const { token = "" } = useParams();
  const collection = useImageConsentCollection(null, token);
  const [birthDate, setBirthDate] = useState("");
  const [form, setForm] = useState(emptyImageConsentForm);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const minor = useMemo(() => {
    if (!birthDate) return false;
    return validateConsentSubmission({
      birthDate,
      readConfirmed: true,
      decision: "nao_autorizado",
      termVersion: IMAGE_CONSENT_VERSION,
      actorRole: "aluno",
    })?.includes("responsável") ?? false;
  }, [birthDate]);

  const submit = async () => {
    if (collection.data !== true || collection.isError) return;
    const message = validateConsentSubmission({
      birthDate,
      readConfirmed: form.readConfirmed,
      decision: form.decision,
      termVersion: IMAGE_CONSENT_VERSION,
      actorRole: minor ? "responsavel" : "aluno",
      actorName: form.actorName,
      relationship: form.relationship,
      legalAuthorityConfirmed: form.legalAuthorityConfirmed,
    });
    if (!birthDate) {
      setError("Informe a data de nascimento do aluno.");
      return;
    }
    if (minor && form.actorName.trim().length < 3) {
      setError("Informe o nome completo do responsável legal.");
      return;
    }
    if (minor && form.relationship.trim().length < 2) {
      setError("Informe o vínculo com o menor.");
      return;
    }
    if (message) {
      setError(message);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await callEdgeFunction("image-consent", {
        token,
        decision: form.decision,
        read_confirmed: true,
        actor_name: minor ? form.actorName : form.actorName,
        actor_role: minor ? "responsavel" : "aluno",
        relationship: form.relationship || null,
        document: form.document || null,
        contact: form.contact || null,
        legal_authority_confirmed: minor ? form.legalAuthorityConfirmed : false,
        term_version: IMAGE_CONSENT_VERSION,
      }, { requireAuth: false });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível registrar a manifestação.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto min-h-dvh w-full max-w-xl px-4 py-8">
      <h1 className="font-display text-2xl font-bold">Autorização de uso de imagem</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Este link é individual, tem validade limitada e pode ser usado uma vez. A autorização continua facultativa.
      </p>
      {done ? (
        <p className="mt-6 text-sm">Sua decisão foi registrada. A administração poderá conferir o comprovante.</p>
      ) : collection.data !== true || collection.isError ? (
        <p className="mt-6 text-sm" role="status">{collection.isPending ? "Verificando disponibilidade..." : "Esta solicitação não está disponível no momento."}</p>
      ) : (
        <div className="mt-6 space-y-4">
          <label className="block text-sm">
            Data de nascimento do aluno
            <input
              className="mt-1 h-11 w-full rounded-md border border-input bg-background px-3"
              type="date"
              value={birthDate}
              onChange={(event) => setBirthDate(event.target.value)}
            />
          </label>
          {birthDate && minor ? (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="link-actor-name">Nome completo do responsável legal *</Label>
                <Input id="link-actor-name" value={form.actorName} onChange={(e) => setForm({ ...form, actorName: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="link-relationship">Vínculo com o menor *</Label>
                <Input id="link-relationship" placeholder="Pai, mãe ou responsável legal" value={form.relationship} onChange={(e) => setForm({ ...form, relationship: e.target.value })} />
              </div>
            </div>
          ) : null}
          {birthDate ? <ImageConsentFields birthDate={birthDate} value={form} onChange={setForm} error={error} /> : null}
          {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
          <Button type="button" className="min-h-11" onClick={() => void submit()} disabled={submitting || token.length < 32}>
            {submitting ? "Registrando..." : "Registrar decisão"}
          </Button>
        </div>
      )}
    </main>
  );
}
