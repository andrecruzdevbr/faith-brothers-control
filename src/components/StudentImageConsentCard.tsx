import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { ImageConsentFields, emptyImageConsentForm } from "@/components/ImageConsentFields";
import {
  IMAGE_CONSENT_VERSION,
  consentDisplayStatus,
  validateConsentSubmission,
  type ImageConsentActorRole,
  type ImageConsentDecision,
  type ImageConsentVerification,
  type StoredConsent,
} from "@/lib/image-consent";
import { isMinor } from "@/lib/student-age";

type Props = { studentId: string; birthDate?: string | null; studentName?: string | null };

export function StudentImageConsentCard({ studentId, birthDate, studentName }: Props) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(emptyImageConsentForm);
  const [saving, setSaving] = useState(false);
  const minor = Boolean(birthDate) && isMinor(birthDate);

  const { data: latest } = useQuery({
    queryKey: ["own-image-consent", studentId],
    queryFn: async () => {
      const db = supabase as unknown as {
        from: (table: string) => {
          select: (columns: string) => {
            eq: (column: string, value: string) => {
              order: (column: string, options: { ascending: boolean }) => {
                limit: (count: number) => {
                  maybeSingle: () => Promise<{
                    data: {
                      id: string;
                      decision: ImageConsentDecision;
                      actor_role: ImageConsentActorRole;
                      verification_status: ImageConsentVerification;
                      created_at: string;
                    } | null;
                    error: { message: string } | null;
                  }>;
                };
              };
            };
          };
        };
      };
      const { data, error } = await db
        .from("student_image_consents")
        .select("id, decision, actor_role, verification_status, created_at, recorded_seq")
        .eq("student_id", studentId)
        .order("recorded_seq", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
  });

  const stored: StoredConsent | null = latest
    ? {
        id: latest.id,
        decision: latest.decision as ImageConsentDecision,
        actorRole: latest.actor_role as ImageConsentActorRole,
        verificationStatus: latest.verification_status as ImageConsentVerification,
        createdAt: latest.created_at,
      }
    : null;
  const display = consentDisplayStatus({ latest: stored, birthDate });

  const save = async () => {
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
      {minor ? (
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
