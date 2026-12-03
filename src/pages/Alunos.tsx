import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Search, Plus, ChevronLeft, ChevronRight, Check, Loader2, Shield, Wallet, X, Cake } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { QueryLoadError } from "@/components/QueryLoadError";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StudentBillingTaxIdEditor } from "@/components/StudentBillingTaxIdEditor";
import { StudentPlanEditor } from "@/components/StudentPlanEditor";
import { StudentBirthEditor } from "@/components/StudentBirthEditor";
import { PrepaidApprovalDialog } from "@/components/PrepaidApprovalDialog";
import { VeteranPeriodDialog } from "@/components/VeteranPeriodDialog";
import { AdminNewStudentDialog } from "@/components/AdminNewStudentDialog";
import { canCreateStudentViaAdmin } from "@/lib/admin-new-student";
import {
  getAdminStudentStatusLabel,
  shouldShowApproveRegistrationButton,
  shouldShowMachinePaymentButton,
  shouldShowRejectButton,
  needsVeteranModality,
} from "@/lib/registration-approval";
import { supabase } from "@/integrations/supabase/client";
import { useAcademyId, useStudents } from "@/hooks/useQueries";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { formatWhatsapp } from "@/lib/whatsapp-auth";
import { callEdgeFunction } from "@/lib/api";
import { BILLING_STATUS_LABELS, PAGE_SIZE } from "@/lib/constants";
import {
  formatBillingTaxIdLabel,
  isMissingBillingTaxId,
  type MaskedTaxIdInfo,
} from "@/lib/tax-id";
import {
  formatPendingPlanChangeLabel,
  formatPlanCurrentLabel,
} from "@/lib/plans";
import { formatAgeDisplay, formatBirthDateDisplay, getAgeYears } from "@/lib/student-age";
import { needsAdminCommercialDefinition } from "@/lib/commercial-terms";
import { buildStoredConsentFromRows, consentDisplayStatus, consentStatusClass, currentConsentRow } from "@/lib/image-consent";
import { EnrollmentCommercialDialog } from "@/components/EnrollmentCommercialDialog";
import { ImageConsentAdminPanel } from "@/components/ImageConsentAdminPanel";
import type { Enums } from "@/integrations/supabase/types";

type PendingPlanChangeRow = {
  id: string;
  student_id: string;
  requested_plan_id: string;
  requested_plan?: { name: string; monthly_price: number } | { name: string; monthly_price: number }[] | null;
};

const beltColors: Record<string, string> = {
  Branca: "bg-foreground",
  Cinza: "bg-gray-400",
  Amarela: "bg-yellow-400",
  Laranja: "bg-orange-500",
  Verde: "bg-green-600",
  Azul: "bg-blue-600",
  Roxa: "bg-purple-600",
  Marrom: "bg-amber-800",
  Preta: "bg-foreground",
};

function getFinancialBadge(status: Enums<"billing_status"> | null | undefined, dueDate: string | null | undefined) {
  if (!status) return { label: "Sem cobrança", class: "text-muted-foreground bg-secondary" };
  if (status === "vencido") return { label: "Atrasado", class: "text-destructive bg-destructive/10" };
  if (status === "pago") return { label: "Em dia", class: "text-success bg-success/10" };
  if (dueDate) {
    const days = Math.ceil((new Date(dueDate + "T12:00:00").getTime() - Date.now()) / 86400000);
    if (days >= 0 && days <= 7) return { label: "Vence breve", class: "text-warning bg-warning/10" };
  }
  if (["pendente", "gerado", "enviado_whatsapp"].includes(status)) {
    return { label: BILLING_STATUS_LABELS[status] ?? status, class: "text-warning bg-warning/10" };
  }
  return { label: BILLING_STATUS_LABELS[status] ?? status, class: "text-muted-foreground bg-secondary" };
}

function getInitials(name: string) {
  return name.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase();
}

async function fetchMaskedTaxIdMap(
  academyId: string,
  studentIds: string[],
): Promise<Map<string, MaskedTaxIdInfo>> {
  const map = new Map<string, MaskedTaxIdInfo>();

  // Prefer batch RPC (migration 20260729120000). Fallback: per-student masked RPC.
  const { data: batch, error: batchError } = await supabase.rpc("list_student_billing_tax_id_masked", {
    _academy_id: academyId,
  });

  if (!batchError && Array.isArray(batch)) {
    for (const row of batch) {
      map.set(row.student_id, {
        masked: row.masked ?? null,
        has_tax_id: !!row.has_tax_id,
      });
    }
    return map;
  }

  const rows = await Promise.all(
    studentIds.map(async (id) => {
      const { data, error } = await supabase.rpc("get_student_billing_tax_id_masked", {
        _student_id: id,
      });
      if (error) {
        return [id, { masked: null, has_tax_id: false } satisfies MaskedTaxIdInfo] as const;
      }
      const row = (Array.isArray(data) ? data[0] : data) as MaskedTaxIdInfo | undefined;
      return [
        id,
        { masked: row?.masked ?? null, has_tax_id: !!row?.has_tax_id } satisfies MaskedTaxIdInfo,
      ] as const;
    }),
  );

  for (const [id, info] of rows) map.set(id, info);
  return map;
}

const Alunos = () => {
  const { isAdmin, isStaff, roles } = useAuth();
  const canCreateStudent = canCreateStudentViaAdmin(roles);
  const [newStudentOpen, setNewStudentOpen] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: academyId, isError: academyError, error: academyErr, refetch: refetchAcademy } = useAcademyId();

  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [taxStudent, setTaxStudent] = useState<{ id: string; name: string } | null>(null);
  const [planStudent, setPlanStudent] = useState<{
    id: string;
    name: string;
    planId: string | null;
  } | null>(null);
  const [birthStudent, setBirthStudent] = useState<{
    id: string;
    name: string;
    birthDate: string | null;
    guardianName: string | null;
  } | null>(null);
  const [prepaidStudent, setPrepaidStudent] = useState<{
    id: string;
    full_name: string;
    plan_id: string | null;
    requested_payment_method?: string | null;
    requested_installments?: number | null;
    payment_review_status?: string | null;
    pending_family_group_id?: string | null;
    pending_family_invite_code?: string | null;
    plans?: {
      name?: string | null;
      monthly_price?: number | null;
      package_total_amount?: number | null;
      duration_months?: number | null;
      billing_mode?: string | null;
      allows_installments?: boolean | null;
      max_installments?: number | null;
      training_days_per_week?: number | null;
    } | null;
  } | null>(null);
  const [consentFilter, setConsentFilter] = useState("todos");
  const [ageFilter, setAgeFilter] = useState("todos");
  const [consentStudent, setConsentStudent] = useState<{
    id: string;
    full_name: string;
    birth_date?: string | null;
    guardian_name?: string | null;
  } | null>(null);
  const [commercialStudent, setCommercialStudent] = useState<{
    id: string;
    full_name: string;
    birth_date?: string | null;
    belt?: string | null;
    guardian_name?: string | null;
    registration_audience?: string | null;
  } | null>(null);
  const [veteranPeriodStudent, setVeteranPeriodStudent] = useState<{
    id: string;
    full_name: string;
    academy_id?: string | null;
    requested_training_days?: number | null;
  } | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const { data, isLoading, isFetching, isError: studentsError, error: studentsErr, refetch: refetchStudents } = useStudents(page, search);
  const students = data?.students ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const studentIds = students.map((s) => s.id);
  const listError = academyError || studentsError;
  const listErrorMessage = academyError
    ? (academyErr instanceof Error ? academyErr.message : "Erro ao identificar a academia.")
    : (studentsErr instanceof Error ? studentsErr.message : "Erro ao carregar alunos.");

  const { data: financialMap, isError: financialMapError } = useQuery({
    queryKey: ["student-financial-map", academyId],
    enabled: !!academyId,
    queryFn: async () => {
      const { data: rows, error } = await supabase
        .from("student_financial_overview")
        .select("student_id, status, due_date, plan_name")
        .eq("academy_id", academyId!);
      if (error) throw error;
      return new Map((rows ?? []).map((r) => [r.student_id!, r]));
    },
  });

  const { data: taxIdMap } = useQuery({
    queryKey: ["student-tax-masked", academyId, studentIds.join(",")],
    enabled: !!academyId && isStaff && studentIds.length > 0,
    queryFn: () => fetchMaskedTaxIdMap(academyId!, studentIds),
  });

  const { data: consentSummary } = useQuery({
    queryKey: ["image-consent-summary", academyId],
    enabled: !!academyId && isAdmin,
    queryFn: async () => {
      const { data, error } = await (supabase as unknown as {
        rpc: (fn: string, args: Record<string, string>) => Promise<{ data: Record<string, number> | null; error: { message: string } | null }>;
      }).rpc("image_consent_summary", { _academy_id: academyId! });
      if (error) throw error;
      return data;
    },
  });

  const { data: consentByStudent } = useQuery({
    queryKey: ["image-consent-page", studentIds.join(",")],
    enabled: isStaff && studentIds.length > 0,
    queryFn: async () => {
      const db = supabase as unknown as {
        from: (table: string) => {
          select: (columns: string) => {
            in: (column: string, values: string[]) => {
              order: (column: string, options: { ascending: boolean }) => Promise<{
                data: Array<Record<string, string>> | null;
                error: { message: string } | null;
              }>;
            };
          };
        };
      };
      const consents = await db
        .from("student_image_consents")
        .select("id, student_id, decision, actor_role, verification_status, created_at, recorded_seq")
        .in("student_id", studentIds)
        .order("recorded_seq", { ascending: false });
      const events = await db
        .from("image_consent_events")
        .select("consent_id, student_id, event_type, created_at, recorded_seq")
        .in("student_id", studentIds)
        .order("recorded_seq", { ascending: false });
      if (consents.error) throw new Error(consents.error.message);
      if (events.error) throw new Error(events.error.message);
      const map = new Map<string, string>();
      for (const id of studentIds) {
        const latest = currentConsentRow((consents.data ?? []).filter((row) => row.student_id === id));
        const student = students.find((row) => row.id === id);
        const stored = buildStoredConsentFromRows(
          latest
            ? {
                id: latest.id,
                decision: latest.decision,
                actor_role: latest.actor_role,
                verification_status: latest.verification_status,
                created_at: latest.created_at,
              }
            : null,
          (events.data ?? [])
            .filter((event) => event.student_id === id)
            .map((event) => ({
              consent_id: event.consent_id,
              event_type: event.event_type,
              created_at: event.created_at,
            })),
        );
        map.set(id, consentDisplayStatus({
          latest: stored,
          birthDate: student?.birth_date,
        }).status);
      }
      return map;
    },
  });

  const visibleStudents = students.filter((aluno) => {
    const status = consentByStudent?.get(aluno.id) ?? "SEM REGISTRO DE AUTORIZAÇÃO";
    if (consentFilter !== "todos" && status !== consentFilter) return false;
    const age = aluno.birth_date ? getAgeYears(aluno.birth_date) : null;
    if (ageFilter === "adultos" && !(age !== null && age >= 18)) return false;
    if (ageFilter === "menores" && !(age !== null && age < 18)) return false;
    return true;
  });

  const { data: pendingPlanMap } = useQuery({
    queryKey: ["pending-plan-changes", academyId],
    enabled: !!academyId && isStaff,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("student_plan_change_requests")
        .select("id, student_id, requested_plan_id, requested_plan:plans!requested_plan_id(name, monthly_price)")
        .eq("status", "pending");
      if (error) throw error;
      const map = new Map<string, PendingPlanChangeRow>();
      for (const row of (data ?? []) as PendingPlanChangeRow[]) {
        map.set(row.student_id, row);
      }
      return map;
    },
  });

  const invalidatePlanQueries = async () => {
    await queryClient.invalidateQueries({ queryKey: ["students"] });
    await queryClient.invalidateQueries({ queryKey: ["pending-plan-changes"] });
    await queryClient.invalidateQueries({ queryKey: ["student-financial-map"] });
  };

  const handleReviewPlanChange = async (requestId: string, approve: boolean) => {
    setApprovingId(requestId);
    try {
      const { error } = await supabase.rpc(
        approve ? "approve_student_plan_change" : "reject_student_plan_change",
        { _request_id: requestId },
      );
      if (error) throw error;
      toast({
        title: approve ? "Mudança de plano aprovada" : "Mudança de plano recusada",
        description: approve
          ? "O plano atual do aluno foi atualizado."
          : "O plano atual do aluno foi mantido.",
      });
      await invalidatePlanQueries();
    } catch (e) {
      const description =
        e && typeof e === "object" && "message" in e && typeof (e as { message: unknown }).message === "string"
          ? (e as { message: string }).message
          : e instanceof Error
            ? e.message
            : "Tente novamente.";
      toast({ title: "Erro ao processar mudança de plano", description, variant: "destructive" });
    } finally {
      setApprovingId(null);
    }
  };

  const handleApprove = async (
    studentId: string,
    approve: boolean,
    opts?: { isVeteran?: boolean },
  ) => {
    setApprovingId(studentId);
    try {
      const { error } = await supabase.rpc("approve_student", {
        _student_id: studentId,
        _approve: approve,
      });
      if (error) throw error;

      if (approve) {
        let waOk = false;
        let waSkipped = false;
        try {
          const wa = await callEdgeFunction<{
            sent?: boolean;
            skipped?: boolean;
            reason?: string;
          }>(
            "notify-registration-event",
            {
              student_id: studentId,
              event: "approved",
              send_immediately: true,
            },
            { requireAuth: true },
          );
          waOk = wa?.sent === true || wa?.skipped === true;
          waSkipped = wa?.skipped === true;
        } catch {
          waOk = false;
        }

        toast({
          title: opts?.isVeteran ? "Cadastro veterano aprovado" : "Cadastro aprovado",
          description: waOk
            ? waSkipped
              ? "Cadastro aprovado. WhatsApp de aprovação já havia sido registrado (idempotente)."
              : opts?.isVeteran
                ? "WhatsApp de aprovação enviado. Defina plano e pagamento quando os valores estiverem cadastrados."
                : "WhatsApp de aprovação enviado. O pagamento (se houver) continua em etapa separada."
            : "Cadastro aprovado, mas o WhatsApp de aprovação não pôde ser confirmado. Verifique a fila depois.",
          variant: waOk ? "default" : "destructive",
        });
      } else {
        toast({
          title: "Aluno rejeitado",
          description: "O cadastro foi rejeitado.",
        });
      }
      await queryClient.invalidateQueries({ queryKey: ["students"] });
      await queryClient.invalidateQueries({ queryKey: ["student-plan-situation"] });
      await queryClient.invalidateQueries({ queryKey: ["student-financial-map"] });
    } catch (e) {
      const description =
        e && typeof e === "object" && "message" in e && typeof (e as { message: unknown }).message === "string"
          ? (e as { message: string }).message
          : e instanceof Error
            ? e.message
            : "Tente novamente.";
      toast({
        title: "Erro ao processar",
        description,
        variant: "destructive",
      });
    } finally {
      setApprovingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-display font-bold tracking-wider">ALUNOS</h1>
          {isLoading ? (
            <Skeleton className="h-4 w-40 mt-1" />
          ) : listError ? (
            <p className="text-sm text-destructive mt-1">Não foi possível carregar os alunos.</p>
          ) : (
            <p className="text-sm text-muted-foreground mt-1">{total} alunos cadastrados</p>
          )}
        </div>
        {canCreateStudent ? (
          <Button
            className="gradient-primary text-primary-foreground font-medium gap-2"
            onClick={() => setNewStudentOpen(true)}
            disabled={!academyId}
          >
            <Plus className="h-4 w-4" /> Novo Aluno
          </Button>
        ) : null}
      </div>

      {isAdmin && consentSummary ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
          {[
            ["Alunos", consentSummary.total],
            ["Autorizado", consentSummary.autorizado],
            ["Sem autorização", consentSummary.sem_autorizacao],
            ["Revogado", consentSummary.revogado],
            ["Pendências", consentSummary.pendente],
            ["Menores", consentSummary.menores],
            ["Menores sem autorização", consentSummary.menores_sem_autorizacao_comprovada],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-xl border border-border bg-card p-3">
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="text-lg font-semibold">{value ?? 0}</p>
            </div>
          ))}
        </div>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row">
        <label className="text-sm">
          Autorização de imagem
          <select
            className="mt-1 h-11 w-full rounded-md border border-input bg-card px-3"
            value={consentFilter}
            onChange={(event) => setConsentFilter(event.target.value)}
          >
            <option value="todos">Todas</option>
            <option value="AUTORIZADO">Autorizado</option>
            <option value="NÃO AUTORIZADO">Não autorizado</option>
            <option value="REVOGADO">Revogado</option>
            <option value="PENDENTE DE VALIDAÇÃO">Pendente de validação</option>
            <option value="SEM REGISTRO DE AUTORIZAÇÃO">Sem registro</option>
          </select>
        </label>
        <label className="text-sm">
          Faixa etária
          <select
            className="mt-1 h-11 w-full rounded-md border border-input bg-card px-3"
            value={ageFilter}
            onChange={(event) => setAgeFilter(event.target.value)}
          >
            <option value="todos">Todos</option>
            <option value="adultos">Adultos</option>
            <option value="menores">Menores de idade</option>
          </select>
        </label>
      </div>

      <div className="relative flex-1">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          placeholder="Buscar por nome..."
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          className="pl-10 bg-card border-border"
        />
      </div>

      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="rounded-xl border border-border bg-card shadow-card overflow-hidden"
      >
        {isLoading ? (
          <div className="p-4 space-y-3">
            {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
          </div>
        ) : listError ? (
          <div className="p-4">
            <QueryLoadError
              compact
              message={listErrorMessage}
              onRetry={() => {
                void refetchAcademy();
                void refetchStudents();
              }}
            />
          </div>
        ) : students.length === 0 ? (
          <p className="p-8 text-center text-sm text-muted-foreground">Nenhum aluno encontrado.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[48rem]">
              <thead>
                <tr className="border-b border-border bg-secondary/50">
                  <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wider">Aluno</th>
                  <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wider">Faixa</th>
                  <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wider hidden xl:table-cell">Nascimento</th>
                  <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wider hidden md:table-cell">Telefone</th>
                  <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wider hidden lg:table-cell">Plano atual</th>
                  {isStaff && (
                    <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wider">CPF/CNPJ</th>
                  )}
                  <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wider">Financeiro</th>
                  <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wider">Imagem</th>
                  <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wider">Status</th>
                  {isStaff && (
                    <th className="text-left px-4 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wider">Ações</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {visibleStudents.map((aluno) => {
                  const imageStatus = consentByStudent?.get(aluno.id) ?? "SEM REGISTRO DE AUTORIZAÇÃO";
                  const plan = Array.isArray(aluno.plans) ? aluno.plans[0] : aluno.plans;
                  const fin = financialMapError ? undefined : financialMap?.get(aluno.id);
                  const badge = financialMapError
                    ? { label: "Indisponível", class: "text-destructive bg-destructive/10" }
                    : getFinancialBadge(fin?.status ?? null, fin?.due_date ?? null);
                  const isPending = aluno.status === "pendente_aprovacao";
                  const taxInfo = taxIdMap?.get(aluno.id);
                  const taxLabel = formatBillingTaxIdLabel(taxInfo);
                  const taxMissing = isMissingBillingTaxId(taxInfo);
                  const pendingChange = pendingPlanMap?.get(aluno.id);
                  const requestedPlan = pendingChange
                    ? Array.isArray(pendingChange.requested_plan)
                      ? pendingChange.requested_plan[0]
                      : pendingChange.requested_plan
                    : null;
                  const contractedMonthly = Number((aluno as { contracted_monthly_amount?: number | null }).contracted_monthly_amount);
                  const planLabel = formatPlanCurrentLabel(
                    plan
                      ? {
                          name: plan.name,
                          monthly_price: contractedMonthly > 0 ? contractedMonthly : plan.monthly_price,
                        }
                      : fin?.plan_name
                        ? { name: fin.plan_name, monthly_price: null }
                        : null,
                  );

                  return (
                    <tr key={aluno.id} className="border-b border-border/50 hover:bg-secondary/30 transition-colors">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full gradient-primary flex items-center justify-center text-xs font-bold text-primary-foreground">
                            {getInitials(aluno.full_name)}
                          </div>
                          <div className="min-w-0">
                            <span className="text-sm font-medium text-foreground block truncate">{aluno.full_name}</span>
                            {aluno.guardian_name ? (
                              <span className="text-xs text-muted-foreground block truncate">
                                Resp.: {aluno.guardian_name}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <div className={`w-3 h-3 rounded-full ${beltColors[aluno.belt ?? "Branca"] ?? "bg-foreground"}`} />
                          <span className="text-sm text-foreground">{aluno.belt ?? "Branca"}</span>
                          {aluno.degrees > 0 && <span className="text-xs text-muted-foreground">{aluno.degrees}º</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm text-muted-foreground hidden xl:table-cell">
                        <div>{formatBirthDateDisplay(aluno.birth_date)}</div>
                        <div className="text-xs">{formatAgeDisplay(aluno.birth_date)}</div>
                      </td>
                      <td className="px-4 py-3 text-sm text-muted-foreground hidden md:table-cell">{formatWhatsapp(aluno.whatsapp)}</td>
                      <td className="px-4 py-3 hidden lg:table-cell">
                        <div className="text-sm text-muted-foreground">{planLabel}</div>
                        {pendingChange ? (
                          <p className="mt-1 text-xs text-warning">
                            {formatPendingPlanChangeLabel(requestedPlan?.name)}
                          </p>
                        ) : null}
                      </td>
                      {isStaff && (
                        <td className="px-4 py-3">
                          <span
                            className={`text-xs font-medium px-2 py-1 rounded-full ${
                              taxMissing
                                ? "text-warning bg-warning/10"
                                : "text-muted-foreground bg-secondary"
                            }`}
                            title={taxMissing ? "CPF/CNPJ pendente para cobrança" : "Documento mascarado"}
                          >
                            {taxLabel}
                          </span>
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <span className={`text-xs font-medium px-2 py-1 rounded-full ${badge.class}`}>{badge.label}</span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex rounded-full px-2 py-1 text-xs font-medium ${consentStatusClass(imageStatus)}`}>
                          {imageStatus}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`text-xs font-medium px-2 py-1 rounded-full ${
                          aluno.status === "ativo"
                            ? "text-success bg-success/10"
                            : aluno.status === "pendente_aprovacao"
                              ? "text-warning bg-warning/10"
                              : "text-destructive bg-destructive/10"
                        }`}>
                          {getAdminStudentStatusLabel({
                            status: aluno.status,
                            approved_at: (aluno as { approved_at?: string | null }).approved_at,
                            payment_review_status: (aluno as { payment_review_status?: string | null })
                              .payment_review_status,
                            registration_audience: (aluno as { registration_audience?: string | null })
                              .registration_audience,
                            billing_period_status: (aluno as { billing_period_status?: string | null })
                              .billing_period_status,
                          })}
                        </span>
                      </td>
                      {isStaff && (
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-11"
                              onClick={() => setConsentStudent({
                                id: aluno.id,
                                full_name: aluno.full_name,
                                birth_date: aluno.birth_date,
                                guardian_name: aluno.guardian_name,
                              })}
                            >
                              Termos
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 gap-1"
                              disabled={!isAdmin && !!pendingChange}
                              onClick={() =>
                                setPlanStudent({
                                  id: aluno.id,
                                  name: aluno.full_name,
                                  planId: aluno.plan_id,
                                })
                              }
                            >
                              <Wallet className="h-3 w-3" />
                              {isAdmin
                                ? aluno.plan_id
                                  ? "Alterar plano"
                                  : "Vincular plano"
                                : "Solicitar mudança"}
                            </Button>
                            {isAdmin && pendingChange ? (
                              <>
                                <Button
                                  size="sm"
                                  className="gradient-primary text-primary-foreground h-8 gap-1"
                                  disabled={approvingId === pendingChange.id}
                                  onClick={() => void handleReviewPlanChange(pendingChange.id, true)}
                                >
                                  {approvingId === pendingChange.id ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Check className="h-3 w-3" />
                                  )}
                                  Aprovar mudança
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-8 gap-1"
                                  disabled={approvingId === pendingChange.id}
                                  onClick={() => void handleReviewPlanChange(pendingChange.id, false)}
                                >
                                  <X className="h-3 w-3" />
                                  Recusar mudança
                                </Button>
                              </>
                            ) : null}
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 gap-1"
                              onClick={() =>
                                setBirthStudent({
                                  id: aluno.id,
                                  name: aluno.full_name,
                                  birthDate: aluno.birth_date,
                                  guardianName: aluno.guardian_name,
                                })
                              }
                            >
                              <Cake className="h-3 w-3" />
                              {aluno.birth_date ? "Nascimento" : "Informar nascimento"}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 gap-1"
                              onClick={() => setTaxStudent({ id: aluno.id, name: aluno.full_name })}
                            >
                              <Shield className="h-3 w-3" />
                              {taxMissing ? "Informar CPF/CNPJ" : "CPF/CNPJ"}
                            </Button>
                            {isAdmin && isPending ? (
                              <>
                                {shouldShowApproveRegistrationButton({
                                  status: aluno.status,
                                  approved_at: (aluno as { approved_at?: string | null }).approved_at,
                                  payment_review_status: (aluno as { payment_review_status?: string | null })
                                    .payment_review_status,
                                  registration_audience: (aluno as { registration_audience?: string | null })
                                    .registration_audience,
                                  billing_period_status: (aluno as { billing_period_status?: string | null })
                                    .billing_period_status,
                                }) ? (
                                  <Button
                                    size="sm"
                                    className="gradient-primary text-primary-foreground h-8 gap-1"
                                    disabled={approvingId === aluno.id}
                                    onClick={() => {
                                      const pending = {
                                        status: aluno.status,
                                        approved_at: (aluno as { approved_at?: string | null }).approved_at,
                                        plan_id: aluno.plan_id,
                                        registration_audience: (aluno as { registration_audience?: string | null }).registration_audience,
                                        requested_training_days: (aluno as { requested_training_days?: number | null }).requested_training_days,
                                      };
                                      if (needsAdminCommercialDefinition(pending)) {
                                        setCommercialStudent({
                                          id: aluno.id,
                                          full_name: aluno.full_name,
                                          birth_date: aluno.birth_date,
                                          belt: aluno.belt,
                                          guardian_name: aluno.guardian_name,
                                          registration_audience: pending.registration_audience,
                                        });
                                        return;
                                      }
                                      void handleApprove(aluno.id, true, {
                                        isVeteran: pending.registration_audience === "veterano",
                                      });
                                    }}
                                  >
                                    {approvingId === aluno.id ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <Check className="h-3 w-3" />
                                    )}
                                    Aprovar cadastro
                                  </Button>
                                ) : null}
                                {shouldShowMachinePaymentButton({
                                  status: aluno.status,
                                  approved_at: (aluno as { approved_at?: string | null }).approved_at,
                                  payment_review_status: (aluno as { payment_review_status?: string | null })
                                    .payment_review_status,
                                }) ? (
                                  <Button
                                    size="sm"
                                    className="gradient-primary text-primary-foreground h-8 gap-1"
                                    onClick={() => {
                                      const plan = Array.isArray(aluno.plans) ? aluno.plans[0] : aluno.plans;
                                      setPrepaidStudent({
                                        id: aluno.id,
                                        full_name: aluno.full_name,
                                        plan_id: aluno.plan_id,
                                        requested_payment_method: (aluno as { requested_payment_method?: string })
                                          .requested_payment_method,
                                        requested_installments: (aluno as { requested_installments?: number })
                                          .requested_installments,
                                        payment_review_status: (aluno as { payment_review_status?: string })
                                          .payment_review_status,
                                        pending_family_group_id: (aluno as { pending_family_group_id?: string })
                                          .pending_family_group_id,
                                        pending_family_invite_code: (aluno as {
                                          pending_family_invite_code?: string;
                                        }).pending_family_invite_code,
                                        plans: plan,
                                      });
                                    }}
                                  >
                                    <Wallet className="h-3 w-3" />
                                    Pagamento aprovado
                                  </Button>
                                ) : null}
                                {needsVeteranModality({
                                  status: aluno.status,
                                  approved_at: (aluno as { approved_at?: string | null }).approved_at,
                                  registration_audience: (aluno as { registration_audience?: string | null })
                                    .registration_audience,
                                  billing_period_status: (aluno as { billing_period_status?: string | null })
                                    .billing_period_status,
                                  payment_review_status: (aluno as { payment_review_status?: string | null })
                                    .payment_review_status,
                                }) &&
                                !shouldShowMachinePaymentButton({
                                  status: aluno.status,
                                  approved_at: (aluno as { approved_at?: string | null }).approved_at,
                                  payment_review_status: (aluno as { payment_review_status?: string | null })
                                    .payment_review_status,
                                }) ? (
                                  <Button
                                    size="sm"
                                    className="gradient-primary text-primary-foreground h-8 gap-1"
                                    onClick={() =>
                                      setVeteranPeriodStudent({
                                        id: aluno.id,
                                        full_name: aluno.full_name,
                                        academy_id: aluno.academy_id,
                                        requested_training_days: (aluno as {
                                          requested_training_days?: number | null;
                                        }).requested_training_days,
                                      })
                                    }
                                  >
                                    Definir modalidade
                                  </Button>
                                ) : null}
                                {shouldShowRejectButton({
                                  status: aluno.status,
                                  approved_at: (aluno as { approved_at?: string | null }).approved_at,
                                }) ? (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-8"
                                    disabled={approvingId === aluno.id}
                                    onClick={() => void handleApprove(aluno.id, false)}
                                  >
                                    Rejeitar
                                  </Button>
                                ) : null}
                              </>
                            ) : null}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!isLoading && totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-border">
            <p className="text-xs text-muted-foreground">
              Página {page} de {totalPages} • {total} registros
              {isFetching && !isLoading && " • Atualizando..."}
            </p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                <ChevronLeft className="h-4 w-4 mr-1" /> Anterior
              </Button>
              <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                Próxima <ChevronRight className="h-4 w-4 ml-1" />
              </Button>
            </div>
          </div>
        )}
      </motion.div>

      <Dialog open={!!taxStudent} onOpenChange={(open) => !open && setTaxStudent(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>CPF/CNPJ de cobrança — {taxStudent?.name}</DialogTitle>
          </DialogHeader>
          {taxStudent && (
            <StudentBillingTaxIdEditor
              studentId={taxStudent.id}
              onSaved={() => {
                void queryClient.invalidateQueries({ queryKey: ["student-tax-masked"] });
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!planStudent} onOpenChange={(open) => !open && setPlanStudent(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {isAdmin
                ? planStudent?.planId
                  ? "Alterar plano"
                  : "Vincular plano"
                : "Solicitar mudança de plano"}{" "}
              — {planStudent?.name}
            </DialogTitle>
          </DialogHeader>
          {planStudent && academyId && (
            <StudentPlanEditor
              studentId={planStudent.id}
              academyId={academyId}
              currentPlanId={planStudent.planId}
              mode={isAdmin ? "admin" : "request"}
              onSaved={() => {
                void invalidatePlanQueries();
                setPlanStudent(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!birthStudent} onOpenChange={(open) => !open && setBirthStudent(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Nascimento / responsável — {birthStudent?.name}</DialogTitle>
          </DialogHeader>
          {birthStudent && (
            <StudentBirthEditor
              studentId={birthStudent.id}
              studentName={birthStudent.name}
              birthDate={birthStudent.birthDate}
              guardianName={birthStudent.guardianName}
              onSaved={() => {
                void queryClient.invalidateQueries({ queryKey: ["students"] });
                setBirthStudent(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!prepaidStudent} onOpenChange={(open) => !open && setPrepaidStudent(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {(prepaidStudent as { pending_family_group_id?: string | null } | null)?.pending_family_group_id
                ? "Aprovação familiar / pagamento"
                : "Aprovação de pacote / pagamento"}
            </DialogTitle>
          </DialogHeader>
          {prepaidStudent && (
            <PrepaidApprovalDialog
              student={prepaidStudent}
              onDone={() => {
                void queryClient.invalidateQueries({ queryKey: ["students"] });
                void queryClient.invalidateQueries({ queryKey: ["student-plan-situation"] });
                void queryClient.invalidateQueries({ queryKey: ["student-financial-map"] });
                setPrepaidStudent(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <ImageConsentAdminPanel
        academyId={academyId}
        open={!!consentStudent}
        student={consentStudent}
        onOpenChange={(open) => {
          if (!open) setConsentStudent(null);
        }}
      />

      <EnrollmentCommercialDialog
        open={!!commercialStudent}
        student={commercialStudent}
        onOpenChange={(open) => {
          if (!open) setCommercialStudent(null);
        }}
        onApproved={async (studentId) => {
          await handleApprove(studentId, true, {
            isVeteran: commercialStudent?.registration_audience === "veterano",
          });
          setCommercialStudent(null);
        }}
      />

      <Dialog
        open={!!veteranPeriodStudent}
        onOpenChange={(open) => !open && setVeteranPeriodStudent(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Plano e pagamento do veterano</DialogTitle>
          </DialogHeader>
          {veteranPeriodStudent && (
            <VeteranPeriodDialog
              student={veteranPeriodStudent}
              onDone={() => {
                void queryClient.invalidateQueries({ queryKey: ["students"] });
                void queryClient.invalidateQueries({ queryKey: ["student-plan-situation"] });
                setVeteranPeriodStudent(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      {academyId ? (
        <AdminNewStudentDialog
          open={newStudentOpen}
          onOpenChange={setNewStudentOpen}
          academyId={academyId}
          onCreated={() => {
            void queryClient.invalidateQueries({ queryKey: ["students"] });
            void queryClient.invalidateQueries({ queryKey: ["student-financial-map"] });
          }}
        />
      ) : null}
    </div>
  );
};

export default Alunos;
