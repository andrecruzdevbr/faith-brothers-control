import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  CommercialTermsFields,
  commercialTermsArgs,
  dueDateLabels,
  loadStudentCommercialContext,
  useCommercialTermsForm,
  type StudentCommercialContext,
} from "@/components/CommercialTermsFields";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { formatCurrency } from "@/lib/api";
import { PAYMENT_METHOD_LABELS } from "@/lib/commercial-terms";
import { buildStoredConsentFromRows, consentDisplayStatus, currentConsentRow } from "@/lib/image-consent";
import { brazilCivilDate } from "@/lib/in-person-monthly";
import { formatAgeDisplay } from "@/lib/student-age";

type StudentRef = {
  id: string;
  full_name: string;
  birth_date?: string | null;
  belt?: string | null;
  guardian_name?: string | null;
  registration_audience?: string | null;
};

type Props = {
  open: boolean;
  student: StudentRef | null;
  onOpenChange: (open: boolean) => void;
  onApproved: (studentId: string) => Promise<void>;
};

export function EnrollmentCommercialDialog({ open, student, onOpenChange, onApproved }: Props) {
  const { toast } = useToast();
  const [context, setContext] = useState<StudentCommercialContext | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [consentLabel, setConsentLabel] = useState("SEM REGISTRO DE AUTORIZAÇÃO");
  const [error, setError] = useState<string | null>(null);

  const form = useCommercialTermsForm({
    plans: context?.plans ?? [],
    isFamily: !!context?.familyGroupId,
    familyMemberCount: context?.familyMemberCount ?? null,
    initial: context?.initial ?? null,
    resetKey: open ? student?.id ?? null : null,
  });
  const { snapshot, settlement } = form;

  useEffect(() => {
    if (!open || !student) return;
    setConfirming(false);
    setError(null);
    setContext(null);
    void (async () => {
      setContext(await loadStudentCommercialContext(student.id));
      const consentClient = supabase as unknown as {
        from: (table: string) => {
          select: (columns: string) => {
            eq: (column: string, value: string) => {
              order: (column: string, opts: { ascending: boolean }) => Promise<{ data: Array<Record<string, string | null>> | null }>;
            };
          };
        };
      };
      const consentResult = await consentClient
        .from("student_image_consents")
        .select("id, decision, actor_role, verification_status, created_at, recorded_seq")
        .eq("student_id", student.id)
        .order("recorded_seq", { ascending: false });
      const eventResult = await consentClient
        .from("image_consent_events")
        .select("consent_id, event_type, created_at, recorded_seq")
        .eq("student_id", student.id)
        .order("recorded_seq", { ascending: false });
      const row = currentConsentRow(consentResult.data ?? []);
      const stored = buildStoredConsentFromRows(
        row
          ? {
              id: String(row.id),
              decision: String(row.decision),
              actor_role: String(row.actor_role),
              verification_status: String(row.verification_status),
              created_at: String(row.created_at),
            }
          : null,
        (eventResult.data ?? []).map((event) => ({
          consent_id: event.consent_id,
          event_type: String(event.event_type),
          created_at: String(event.created_at),
        })),
      );
      setConsentLabel(consentDisplayStatus({ latest: stored, birthDate: student.birth_date }).status);
    })();
  }, [open, student]);

  const submit = async () => {
    if (!student || !snapshot) return;
    setSubmitting(true);
    setError(null);
    try {
      const db = supabase as unknown as {
        rpc: (
          fn: string,
          args: Record<string, unknown>,
        ) => Promise<{ error: { message: string } | null }>;
      };
      const { error: rpcError } = await db.rpc(
        "approve_enrollment_with_terms",
        commercialTermsArgs(student.id, snapshot, form.notes),
      );
      if (rpcError) throw new Error(rpcError.message);
      if (settlement === "monthly_in_person") {
        const { error: monthlyError } = await db.rpc("activate_in_person_monthly_enrollment", {
          _student_id: student.id,
          _today: brazilCivilDate(new Date()),
        });
        if (monthlyError) throw new Error(monthlyError.message);
      }
      await onApproved(student.id);
      onOpenChange(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Não foi possível aprovar.";
      setError(message);
      toast({ title: "Aprovação não concluída", description: message, variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Condições comerciais e aprovação</DialogTitle>
          <DialogDescription>
            Somente o administrador confirma plano e pagamento, inclusive quando a inscrição antiga já trouxe essas informações. O catálogo oficial não é alterado e um valor negociado permanece só neste contrato.
          </DialogDescription>
        </DialogHeader>

        {!student ? null : confirming && snapshot ? (
          <div className="space-y-2 text-sm">
            <p><strong>Aluno:</strong> {student.full_name}</p>
            <p><strong>Idade:</strong> {formatAgeDisplay(student.birth_date)}</p>
            <p><strong>Categoria comercial:</strong> {student.registration_audience === "veterano" ? "Veterano (legado)" : student.registration_audience === "new_student" ? "Iniciante (legado)" : "Não informada"}</p>
            <p><strong>Faixa:</strong> {student.belt || "Branca"}</p>
            <p><strong>Responsável legal:</strong> {student.guardian_name || "Não se aplica"}</p>
            <p><strong>Plano:</strong> {snapshot.planName}</p>
            <p><strong>Frequência:</strong> {snapshot.weeklyFrequency ? `${snapshot.weeklyFrequency}x por semana` : "Conforme o plano"}</p>
            <p><strong>Vigência:</strong> {snapshot.durationMonths} {snapshot.durationMonths === 1 ? "mês" : "meses"}{snapshot.startsOn ? `, início ${snapshot.startsOn}` : ""}</p>
            <p><strong>Valor contratado:</strong> {formatCurrency(snapshot.contractedTotal)}</p>
            <p><strong>Referência mensal:</strong> {formatCurrency(snapshot.contractedMonthly)}</p>
            {snapshot.mode === "custom" && snapshot.catalogTotal > 0 ? (
              <p><strong>Referência oficial:</strong> {formatCurrency(snapshot.catalogTotal)} (inalterada no catálogo)</p>
            ) : null}
            <p><strong>Forma de pagamento:</strong> {PAYMENT_METHOD_LABELS[snapshot.paymentMethod]}</p>
            <p>
              <strong>Parcelamento:</strong>{" "}
              {snapshot.recurring
                ? "Recorrente"
                : snapshot.installmentAmounts.map((amount) => formatCurrency(amount)).join(", ")}
            </p>
            <p><strong>Vencimentos:</strong> {dueDateLabels(snapshot).join(", ") || "Informe a data de início"}</p>
            <p><strong>Uso de imagem:</strong> {consentLabel}</p>
            {settlement === "monthly_in_person" ? (
              <p className="text-xs text-muted-foreground">
                Mensalidade presencial. Cada competência é confirmada pelo administrador. O vencimento desta condição é o dia informado e o atraso começa no dia seguinte. Um pacote antecipado de vários meses não usa esta regra.
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              A recusa da autorização de imagem não impede esta aprovação. Nenhuma cobrança é marcada como paga apenas pela escolha da forma de pagamento.
            </p>
            {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
          </div>
        ) : !context ? (
          <p className="text-sm text-muted-foreground">Carregando planos...</p>
        ) : (
          <CommercialTermsFields form={form} idPrefix="approval" />
        )}

        <DialogFooter className="gap-2">
          {confirming ? (
            <>
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setConfirming(false)}>Voltar e editar</Button>
              <Button type="button" className="min-h-11" disabled={submitting} onClick={() => void submit()}>
                {submitting ? "Confirmando..." : "Confirmar aprovação"}
              </Button>
            </>
          ) : (
            <Button type="button" className="min-h-11" disabled={!snapshot} onClick={() => setConfirming(true)}>
              Revisar e aprovar
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
