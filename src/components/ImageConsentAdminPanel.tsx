import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useImageConsentCollection } from "@/hooks/useImageConsentCollection";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { buildConsentPdf, downloadConsentPdf } from "@/lib/consent-pdf";
import {
  buildStoredConsentFromRows,
  consentDisplayStatus,
  currentConsentRow,
  consentStatusClass,
  type ImageConsentActorRole,
  type ImageConsentDecision,
  type ImageConsentVerification,
} from "@/lib/image-consent";
import { formatAgeDisplay } from "@/lib/student-age";

type ConsentRow = {
  id: string;
  actor_name: string;
  actor_role: ImageConsentActorRole;
  relationship: string | null;
  decision: ImageConsentDecision;
  term_version: string;
  term_text: string;
  read_confirmed?: boolean;
  content_hash: string;
  verification_status: ImageConsentVerification;
  origin: string;
  created_at: string;
  recorded_seq?: number | string | null;
};

type EventRow = {
  id: string;
  consent_id: string | null;
  event_type: string;
  actor_name: string | null;
  notes: string | null;
  created_at: string;
};

type Props = {
  open: boolean;
  academyId?: string | null;
  student: { id: string; full_name: string; birth_date?: string | null; guardian_name?: string | null } | null;
  onOpenChange: (open: boolean) => void;
};

export function ImageConsentAdminPanel({ open, academyId, student, onOpenChange }: Props) {
  const collection = useImageConsentCollection(academyId);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const studentId = student?.id ?? "";

  const { data, refetch, isLoading } = useQuery({
    queryKey: ["image-consent-student", studentId],
    enabled: open && !!studentId,
    queryFn: async () => {
      const db = supabase as unknown as {
        from: (table: string) => {
          select: (columns: string) => {
            eq: (column: string, value: string) => {
              order: (column: string, options: { ascending: boolean }) => Promise<{
                data: ConsentRow[] | EventRow[] | null;
                error: { message: string } | null;
              }>;
            };
          };
        };
      };
      const consents = await db
        .from("student_image_consents")
        .select("id, actor_name, actor_role, relationship, decision, term_version, term_text, read_confirmed, content_hash, verification_status, origin, created_at, recorded_seq")
        .eq("student_id", studentId)
        .order("recorded_seq", { ascending: false });
      if (consents.error) throw new Error(consents.error.message);
      const events = await db
        .from("image_consent_events")
        .select("id, consent_id, event_type, actor_name, notes, created_at, recorded_seq")
        .eq("student_id", studentId)
        .order("recorded_seq", { ascending: false });
      if (events.error) throw new Error(events.error.message);
      return {
        consents: (consents.data ?? []) as ConsentRow[],
        events: (events.data ?? []) as EventRow[],
      };
    },
  });

  const latest = currentConsentRow(data?.consents ?? []);
  const stored = buildStoredConsentFromRows(latest, data?.events ?? []);
  const display = consentDisplayStatus({ latest: stored, birthDate: student?.birth_date });

  const downloadReceipt = (row: ConsentRow) => {
    if (!student) return;
    const isCurrent = row.id === latest?.id;
    const bytes = buildConsentPdf({
      consentId: row.id,
      studentName: student.full_name,
      studentId: student.id,
      guardianName: row.actor_role === "responsavel" ? row.actor_name : null,
      relationship: row.relationship,
      decisionLabel: row.decision === "autorizado" ? "AUTORIZO" : "NÃO AUTORIZO",
      displayStatus: isCurrent ? display.status : "Registro histórico preservado (não é a manifestação vigente)",
      termTitle: "TERMO DE AUTORIZAÇÃO DE USO DE IMAGEM",
      termBody: row.term_text,
      termVersion: row.term_version,
      recordedAt: row.created_at,
      verificationLabel: isCurrent ? (stored?.verificationStatus ?? row.verification_status) : row.verification_status,
      integrityId: row.content_hash,
      readConfirmed: row.read_confirmed !== false,
      recordedByName: row.actor_name,
      recordedByRole: row.actor_role === "responsavel" ? "responsável legal" : "aluno",
      origin: row.origin,
    });
    downloadConsentPdf(`autorizacao-imagem-${row.id}.pdf`, bytes);
  };

  const run = async (title: string, action: () => Promise<{ error: { message: string } | null; data?: unknown }>) => {
    const { error, data: result } = await action();
    if (error) {
      toast({ title, description: error.message, variant: "destructive" });
      return result;
    }
    await refetch();
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["image-consent-summary"] }),
      queryClient.invalidateQueries({ queryKey: ["image-consent-page"] }),
    ]);
    toast({ title });
    return result;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>TERMOS E AUTORIZAÇÕES</DialogTitle>
          <DialogDescription>
            Consulta da manifestação registrada. A recusa não impede matrícula, plano ou participação.
          </DialogDescription>
        </DialogHeader>
        {!student ? null : isLoading ? (
          <p className="text-sm text-muted-foreground">Carregando histórico…</p>
        ) : (
          <div className="space-y-4 text-sm">
            <p>
              <span className={`inline-flex rounded-full px-2 py-1 text-xs font-medium ${consentStatusClass(display.status)}`}>
                {display.status}
              </span>
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <p><span className="text-muted-foreground">Aluno:</span> {student.full_name}</p>
              <p><span className="text-muted-foreground">Idade:</span> {formatAgeDisplay(student.birth_date)}</p>
              <p><span className="text-muted-foreground">Responsável legal:</span> {latest?.actor_role === "responsavel" ? latest.actor_name : student.guardian_name || "—"}</p>
              <p><span className="text-muted-foreground">Manifestação:</span> {latest ? new Date(latest.created_at).toLocaleString("pt-BR") : "—"}</p>
              <p><span className="text-muted-foreground">Versão:</span> {latest?.term_version ?? "—"}</p>
              <p><span className="text-muted-foreground">Verificação:</span> {stored?.verificationStatus ?? "sem registro"}</p>
            </div>
            {display.conservativeReason ? <p className="text-xs text-muted-foreground">{display.conservativeReason}</p> : null}
            {latest ? (
              <div className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-xl border border-border p-3 text-xs">
                {latest.term_text}
              </div>
            ) : (
              <p>SEM REGISTRO DE AUTORIZAÇÃO. Nenhuma decisão foi presumida.</p>
            )}
            {collection.data === false ? <p>Coleta de novas manifestações desativada.</p> : null}
            {collection.isError ? <p role="alert">Não foi possível verificar a configuração de autorização de imagem.</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={!latest}
                onClick={() => {
                  if (latest) downloadReceipt(latest);
                }}
              >
                Baixar comprovante
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={collection.data !== true || collection.isError}
                onClick={() => void run("Solicitação registrada", async () => {
                  const { data: token, error } = await (supabase as unknown as {
                    rpc: (fn: string, args: Record<string, string>) => Promise<{ data: string | null; error: { message: string } | null }>;
                  }).rpc("create_image_consent_invite", { _student_id: student.id });
                  if (!error && token) {
                    const link = `${window.location.origin}/autorizacao-imagem/${token}`;
                    await navigator.clipboard.writeText(link).catch(() => undefined);
                    toast({
                      title: "Link individual gerado",
                      description: "Copiado para a área de transferência. Validade de 7 dias e uso único. Nenhuma mensagem foi enviada.",
                    });
                  }
                  return { error };
                })}
              >
                Solicitar nova manifestação
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!latest || display.status === "REVOGADO"}
                onClick={() => void run("Revogação registrada", () =>
                  (supabase as unknown as {
                    rpc: (fn: string, args: Record<string, string>) => Promise<{ data: unknown; error: { message: string } | null }>;
                  }).rpc("revoke_image_consent", { _student_id: student.id, _requester_name: student.full_name })
                )}
              >
                Registrar revogação
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!latest || stored?.verificationStatus === "validado_admin" || stored?.verificationStatus === "autenticado"}
                onClick={() => void run("Validação registrada", () =>
                  (supabase as unknown as {
                    rpc: (fn: string, args: Record<string, string>) => Promise<{ data: unknown; error: { message: string } | null }>;
                  }).rpc("validate_image_consent_identity", { _student_id: student.id })
                )}
              >
                Registrar validação de identidade
              </Button>
            </div>
            <div>
              <p className="mb-1 font-medium">Manifestações registradas</p>
              <ul className="space-y-1 text-xs">
                {(data?.consents ?? []).map((row) => (
                  <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2">
                    <span>
                      {new Date(row.created_at).toLocaleString("pt-BR")} — {row.decision === "autorizado" ? "AUTORIZO" : "NÃO AUTORIZO"}
                      {" "}— registrado por {row.actor_name} ({row.actor_role === "responsavel" ? `responsável${row.relationship ? `, ${row.relationship}` : ""}` : "aluno"})
                      {" "}— versão {row.term_version}{row.id === latest?.id ? " — vigente" : ""}
                    </span>
                    <Button type="button" size="sm" variant="outline" onClick={() => downloadReceipt(row)}>
                      PDF
                    </Button>
                  </li>
                ))}
                {(data?.consents.length ?? 0) === 0 ? <li className="text-muted-foreground">Nenhuma manifestação.</li> : null}
              </ul>
            </div>
            <div>
              <p className="mb-1 font-medium">Histórico de manifestações e revogações</p>
              <ul className="space-y-1 text-xs text-muted-foreground">
                {(data?.events ?? []).map((event) => (
                  <li key={event.id}>
                    {new Date(event.created_at).toLocaleString("pt-BR")} — {event.event_type}
                    {event.actor_name ? ` — ${event.actor_name}` : ""}
                    {event.notes ? ` — ${event.notes}` : ""}
                  </li>
                ))}
                {(data?.events.length ?? 0) === 0 ? <li>Nenhum evento.</li> : null}
              </ul>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
