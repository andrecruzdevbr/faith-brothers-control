import { useState } from "react";
import { useImageConsentCollection } from "@/hooks/useImageConsentCollection";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { ImageConsentFields, emptyImageConsentForm } from "@/components/ImageConsentFields";
import {
  IMAGE_CONSENT_VERSION,
  buildStoredConsentFromRows,
  consentDisplayStatus,
  validateConsentSubmission,
} from "@/lib/image-consent";
import { isMinor } from "@/lib/student-age";

type Props = { academyId?: string | null; studentId: string; birthDate?: string | null; studentName?: string | null };

export function StudentImageConsentCard({ academyId, studentId, birthDate, studentName }: Props) {
  const collection = useImageConsentCollection(academyId);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(emptyImageConsentForm);
  const [saving, setSaving] = useState(false);
  const minor = Boolean(birthDate) && isMinor(birthDate);

  const { data: consentState } = useQuery({
    queryKey: ["own-image-consent", studentId],
    queryFn: async () => {
      const db = supabase as unknown as {
        from: (table: string) => {
          select: (columns: string) => {
            eq: (column: string, value: string) => {
              order: (column: string, options: { ascending: boolean }) => {
                limit: (count: number) => Promise<{
                  data: Array<Record<string, string | null>> | null;
                  error: { message: string } | null;
                }>;
              };
            };
          };
        };
      };
      const consentsRes = await db
        .from("student_image_consents")
        .select("id, decision, actor_role, verification_status, created_at, recorded_seq")
        .eq("student_id", studentId)
        .order("recorded_seq", { ascending: false })
        .limit(1);
      if (consentsRes.error) throw new Error(consentsRes.error.message);
      const latestRow = consentsRes.data?.[0] ?? null;
      if (!latestRow) return null;
      const eventsRes = await db
        .from("image_consent_events")
        .select("consent_id, event_type, created_at, recorded_seq")
        .eq("student_id", studentId)
        .order("recorded_seq", { ascending: false })
        .limit(20);
      if (eventsRes.error) throw new Error(eventsRes.error.message);
      return buildStoredConsentFromRows(
        {
          id: String(latestRow.id),
          decision: String(latestRow.decision),
          actor_role: String(latestRow.actor_role),
          verification_status: String(latestRow.verification_status),
          created_at: String(latestRow.created_at),
        },
        (eventsRes.data ?? []).map((event) => ({
          consent_id: event.consent_id,
          event_type: String(event.event_type),
          created_at: String(event.created_at),
        })),
      );
    },
  });

  const display = consentDisplayStatus({ latest: consentState ?? null, birthDate });

  const save = async () => {
    if (collection.data !== true || collection.isError) return;
    const error = validateConsentSubmission({
      birthDate: birthDate ?? "",
      readConfirmed: form.readConfirmed,
      decision: form.decision,
      termVersion: IMAGE_CONSENT_VERSION,
      actorRole: "aluno",
    });
    if (minor) {
      toast({
        title: "Manifestação do responsável",
        description: "O menor não substitui a decisão do pai, da mãe ou do responsável legal. Peça um link à administração.",
        variant: "destructive",
      });
      return;
    }
    if (error) {
      toast({ title: error, variant: "destructive" });
      return;
    }
    setSaving(true);
    const { error: rpcError } = await (supabase as unknown as {
      rpc: (fn: string, args: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
    }).rpc("record_own_image_consent", {
      _decision: form.decision,
      _read_confirmed: true,
      _term_version: IMAGE_CONSENT_VERSION,
    });
    setSaving(false);
    if (rpcError) {
      toast({ title: "Não foi possível registrar", description: rpcError.message, variant: "destructive" });
      return;
    }
    toast({ title: "Decisão registrada" });
    setForm(emptyImageConsentForm());
    await queryClient.invalidateQueries({ queryKey: ["own-image-consent", studentId] });
  };

  return (
    <section className="rounded-xl border border-border bg-card p-4 shadow-card sm:p-6 space-y-4">
      <div>
        <h3 className="font-display text-lg font-bold tracking-wider">TERMOS E AUTORIZAÇÕES</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Situação atual de {studentName ?? "sua conta"}: <strong>{display.status}</strong>
        </p>
        {display.conservativeReason ? <p className="mt-1 text-xs text-muted-foreground">{display.conservativeReason}</p> : null}
      </div>
      {collection.data !== true || collection.isError ? (
        <p className="text-sm">{collection.isError || !academyId ? "Não foi possível verificar a configuração de autorização de imagem." : collection.isPending ? "Verificando disponibilidade..." : "Coleta de novas manifestações desativada. O histórico permanece preservado."}</p>
      ) : minor ? (
        <p className="text-sm">A atualização da autorização de um menor é feita pelo responsável legal, por link individual enviado pela administração.</p>
      ) : (
        <>
          <ImageConsentFields birthDate={birthDate || "2000-01-01"} value={form} onChange={setForm} />
          <Button type="button" onClick={() => void save()} disabled={saving}>
            {saving ? "Registrando..." : "Registrar minha decisão"}
          </Button>
        </>
      )}
    </section>
  );
}
