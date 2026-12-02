import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { formatCurrency, callEdgeFunction } from "@/lib/api";
import {
  PREPAID_PAYMENT_METHOD_LABELS,
  buildCoverageMonths,
  estimatedInstallmentAmount,
  formatCoverageMonthLabel,
  isMachineBillingMode,
  maskTaxId,
  planDisplayTotal,
  resolveInstallments,
  todayIsoDateSaoPaulo,
  type PrepaidPaymentMethod,
} from "@/lib/prepaid-contracts";
import { useToast } from "@/hooks/use-toast";
import { isCustomContractWithoutCatalogPlan, type AppliedCommercialTerm } from "@/lib/commercial-terms";
import type { Tables } from "@/integrations/supabase/types";

export type PrepaidApprovalStudent = {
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
};

type FamilyGroup = Pick<
  Tables<"family_groups">,
  | "id"
  | "name"
  | "invite_code"
  | "financial_responsible_name"
  | "financial_responsible_tax_id"
  | "financial_responsible_phone"
  | "financial_responsible_email"
  | "financial_responsible_student_id"
>;

type FamilyMemberRow = {
  id: string;
  student_id: string;
  relationship: string;
  status: string;
  requested_weekly_frequency?: number | null;
  students: {
    id: string;
    full_name: string;
    status: string;
    plan_id: string | null;
    belt?: string | null;
    degrees?: number | null;
    plans?: { training_days_per_week?: number | null; name?: string | null } | null;
  } | null;
};

type Props = {
  student: PrepaidApprovalStudent;
  onDone: () => void;
};

export function PrepaidApprovalDialog({ student, onDone }: Props) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [family, setFamily] = useState<FamilyGroup | null>(null);
  const [members, setMembers] = useState<FamilyMemberRow[]>([]);
  const [startsOn, setStartsOn] = useState(todayIsoDateSaoPaulo());
  const [paymentMethod, setPaymentMethod] = useState<PrepaidPaymentMethod>(
    (student.requested_payment_method as PrepaidPaymentMethod) || "pix",
  );
  const [installments, setInstallments] = useState(String(student.requested_installments || 1));
  const [totalAmount, setTotalAmount] = useState("");
  const [negotiatedTotal, setNegotiatedTotal] = useState<number | null>(null);
  const [appliedTerm, setAppliedTerm] = useState<AppliedCommercialTerm | null>(null);
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);

  const plan = student.plans;
  const customContract = isCustomContractWithoutCatalogPlan(appliedTerm);
  const isFamily = Boolean(student.pending_family_group_id);
  const duration = customContract
    ? Number(appliedTerm?.duration_months ?? 0)
    : Number(plan?.duration_months ?? 0);
  const catalogTotal = planDisplayTotal({
    billing_mode: plan?.billing_mode,
    package_total_amount: plan?.package_total_amount,
    monthly_price: plan?.monthly_price,
  });
  const defaultTotal = negotiatedTotal && negotiatedTotal > 0 ? negotiatedTotal : catalogTotal;

  useEffect(() => {
    setTotalAmount(String(defaultTotal || ""));
  }, [defaultTotal]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      const { data: contractedRow } = await supabase
        .from("students")
        .select("contracted_total_amount")
        .eq("id", student.id)
        .maybeSingle();
      const terms = supabase as unknown as {
        from: (table: string) => {
          select: (columns: string) => {
            eq: (column: string, value: string) => {
              eq: (column: string, value: string) => {
                order: (column: string, options: { ascending: boolean }) => {
                  limit: (count: number) => {
                    maybeSingle: () => Promise<{ data: AppliedCommercialTerm | null }>;
                  };
                };
              };
            };
          };
        };
      };
      const { data: termRow } = await terms
        .from("enrollment_commercial_terms")
        .select("mode, plan_id, plan_name_snapshot, weekly_frequency, duration_months, billing_mode_snapshot, contracted_total, contracted_monthly, payment_method, installments, starts_on")
        .eq("student_id", student.id)
        .eq("status", "applied")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!cancelled) {
        const stored = Number(contractedRow?.contracted_total_amount);
        const term = (termRow ?? null) as AppliedCommercialTerm | null;
        setAppliedTerm(term);
        const termTotal = Number(term?.contracted_total);
        setNegotiatedTotal(
          Number.isFinite(termTotal) && termTotal > 0
            ? termTotal
            : Number.isFinite(stored) && stored > 0
              ? stored
              : null,
        );
        if (isCustomContractWithoutCatalogPlan(term) && term?.payment_method) {
          setPaymentMethod(term.payment_method as PrepaidPaymentMethod);
          setInstallments(String(term.installments || 1));
          if (term.starts_on) setStartsOn(term.starts_on);
        }
      }
      if (!student.pending_family_group_id) {
        if (!cancelled) {
          setFamily(null);
          setMembers([]);
          setLoading(false);
        }
        return;
      }

      const { data: group, error: groupError } = await supabase
        .from("family_groups")
        .select(
          "id, name, invite_code, financial_responsible_name, financial_responsible_tax_id, financial_responsible_phone, financial_responsible_email, financial_responsible_student_id",
        )
        .eq("id", student.pending_family_group_id)
        .maybeSingle();

      if (groupError) {
        toast({ title: "Erro ao carregar família", description: groupError.message, variant: "destructive" });
        if (!cancelled) setLoading(false);
        return;
      }

      const { data: memberRows, error: membersError } = await supabase
        .from("family_members")
        .select(
          "id, student_id, relationship, status, requested_weekly_frequency, students(id, full_name, status, plan_id, belt, degrees, plans(name, training_days_per_week))",
        )
        .eq("family_group_id", student.pending_family_group_id);

      if (membersError) {
        toast({ title: "Erro ao carregar integrantes", description: membersError.message, variant: "destructive" });
        if (!cancelled) setLoading(false);
        return;
      }

      if (!cancelled) {
        setFamily(group as FamilyGroup | null);
        const list = (memberRows ?? []) as unknown as FamilyMemberRow[];
        setMembers(list);
        setSelectedMemberIds(list.map((m) => m.student_id));
        setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [student.id, student.pending_family_group_id, toast]);

  const months = useMemo(() => buildCoverageMonths(startsOn, duration), [startsOn, duration]);

  const installmentPreview = useMemo(() => {
    const total = Number(totalAmount || defaultTotal || 0);
    const resolved = resolveInstallments({
      paymentMethod,
      requestedInstallments: Number(installments || 1),
      allowsInstallments: customContract ? true : !!plan?.allows_installments,
      maxInstallments: customContract ? Math.max(1, Number(appliedTerm?.installments ?? 1)) : plan?.max_installments ?? 1,
    });
    return {
      installments: resolved.installments,
      error: resolved.error,
      parcel: estimatedInstallmentAmount(total, resolved.installments),
      total,
    };
  }, [paymentMethod, installments, totalAmount, defaultTotal, plan, customContract, appliedTerm?.installments]);

  const confirmPayment = async () => {
    if (!customContract && !student.plan_id) {
      toast({ title: "Aluno sem plano", variant: "destructive" });
      return;
    }
    if (!customContract && !isMachineBillingMode(plan?.billing_mode)) {
      toast({ title: "Plano não é de pagamento antecipado", variant: "destructive" });
      return;
    }
    if (customContract && appliedTerm?.payment_method && paymentMethod !== appliedTerm.payment_method) {
      toast({ title: "A forma de pagamento deve ser a do contrato", variant: "destructive" });
      return;
    }
    if (installmentPreview.error) {
      toast({ title: installmentPreview.error, variant: "destructive" });
      return;
    }

    setSubmitting(true);
    try {
      const meta = {
        user_agent: typeof navigator !== "undefined" ? navigator.userAgent : null,
        confirmed_from: "alunos_prepaid_dialog",
        confirmed_at_client: new Date().toISOString(),
      };

      if (isFamily && family) {
        if (selectedMemberIds.length < 1) {
          throw new Error("Selecione ao menos um integrante coberto");
        }
        const { error } = await supabase.rpc("confirm_family_prepaid_payment", {
          _family_group_id: family.id,
          _plan_id: customContract ? null : student.plan_id,
          _starts_on: startsOn,
          _payment_method: paymentMethod,
          _installments: installmentPreview.installments,
          _member_student_ids: selectedMemberIds,
          _total_amount: installmentPreview.total,
          _confirmation_meta: meta,
        });
        if (error) throw error;
        const { data: contractRow } = await supabase
          .from("student_contracts")
          .select("id")
          .eq("family_group_id", family.id)
          .eq("payment_status", "pago")
          .eq("contract_status", "ativo")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (contractRow?.id) {
          try {
            await callEdgeFunction("notify-contract-approved", {
              contract_id: contractRow.id,
              send_immediately: true,
            });
          } catch {
            // WA queue is best-effort; payment already confirmed
          }
        }
        toast({
          title: "Família liberada",
          description: "Pagamento confirmado. Meses liberados para os integrantes selecionados.",
        });
      } else {
        const { data: contractId, error } = await supabase.rpc("confirm_individual_prepaid_payment", {
          _student_id: student.id,
          _plan_id: customContract ? null : student.plan_id,
          _starts_on: startsOn,
          _payment_method: paymentMethod,
          _installments: installmentPreview.installments,
          _total_amount: installmentPreview.total,
          _confirmation_meta: meta,
        });
        if (error) throw error;
        if (contractId) {
          try {
            await callEdgeFunction("notify-contract-approved", {
              contract_id: contractId,
              send_immediately: true,
            });
          } catch {
            // WA queue is best-effort; payment already confirmed
          }
        }
        toast({
          title: "Pagamento aprovado",
          description: "Meses do pacote liberados. Nenhum boleto Asaas será gerado nesses meses.",
        });
      }
      onDone();
    } catch (e) {
      const description =
        e && typeof e === "object" && "message" in e && typeof (e as { message: unknown }).message === "string"
          ? (e as { message: string }).message
          : e instanceof Error
            ? e.message
            : "Tente novamente.";
      toast({ title: "Não foi possível confirmar", description, variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-10 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin mr-2" /> Carregando revisão…
      </div>
    );
  }

  return (
    <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
      <div className="rounded-lg border border-border bg-secondary/30 p-3 text-sm space-y-1">
        <p>
          <span className="text-muted-foreground">Aluno:</span> {student.full_name}
        </p>
        <p>
          <span className="text-muted-foreground">Plano:</span>{" "}
          {customContract ? appliedTerm?.plan_name_snapshot ?? "Plano personalizado" : plan?.name ?? "—"}
        </p>
        <p>
          <span className="text-muted-foreground">Frequência:</span>{" "}
          {customContract ? appliedTerm?.weekly_frequency ?? "—" : plan?.training_days_per_week ?? "—"} dias/semana
        </p>
        <p className="text-xs text-muted-foreground">
          Regra V1: o mês da data de início conta inteiro, mesmo começando no meio do mês.
        </p>
      </div>

      {isFamily && family ? (
        <div className="rounded-lg border border-border p-3 text-sm space-y-2">
          <p className="font-medium">Família — {family.name}</p>
          <p>
            <span className="text-muted-foreground">Responsável financeiro:</span>{" "}
            {family.financial_responsible_name}
          </p>
          <p>
            <span className="text-muted-foreground">CPF/CNPJ cobrança:</span>{" "}
            {maskTaxId(family.financial_responsible_tax_id)}
          </p>
          <p>
            <span className="text-muted-foreground">WhatsApp:</span>{" "}
            {family.financial_responsible_phone || "—"}
          </p>
          <p>
            <span className="text-muted-foreground">E-mail:</span>{" "}
            {family.financial_responsible_email || "—"}
          </p>
          <div className="space-y-2 pt-2">
            <p className="font-medium">Integrantes / praticantes ({members.length})</p>
            {members.map((m) => {
              const st = Array.isArray(m.students) ? m.students[0] : m.students;
              const checked = selectedMemberIds.includes(m.student_id);
              const freq =
                m.requested_weekly_frequency ??
                st?.plans?.training_days_per_week ??
                plan?.training_days_per_week ??
                "—";
              const belt = st?.belt ?? "Branca";
              const deg = st?.degrees ?? 0;
              return (
                <label key={m.id} className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={checked}
                    onChange={(e) => {
                      setSelectedMemberIds((prev) =>
                        e.target.checked
                          ? [...prev, m.student_id]
                          : prev.filter((id) => id !== m.student_id),
                      );
                    }}
                  />
                  <span>
                    {st?.full_name ?? m.student_id} · {m.relationship} · {freq}x/sem · faixa{" "}
                    {String(belt).toLowerCase()}, {deg} {deg === 1 ? "grau" : "graus"} ·{" "}
                    {st?.status}
                  </span>
                </label>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">
            Ao confirmar: 1 contrato + 1 pagamento + meses liberados para os praticantes
            selecionados. Valor contabilizado uma vez (não multiplica por integrante).
          </p>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="startsOn">Data de início</Label>
          <Input id="startsOn" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Forma de pagamento</Label>
          <Select
            value={paymentMethod}
            onValueChange={(v) => setPaymentMethod(v as PrepaidPaymentMethod)}
            disabled={customContract}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(PREPAID_PAYMENT_METHOD_LABELS) as PrepaidPaymentMethod[]).map((m) => (
                <SelectItem key={m} value={m}>
                  {PREPAID_PAYMENT_METHOD_LABELS[m]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="totalAmount">Valor total</Label>
          <Input
            id="totalAmount"
            inputMode="decimal"
            value={totalAmount}
            disabled={customContract}
            onChange={(e) => setTotalAmount(e.target.value.replace(/[^\d.,]/g, "").replace(",", "."))}
          />
        </div>
        <div className="space-y-1.5">
          <Label>Parcelas</Label>
          <Select
            value={installments}
            onValueChange={setInstallments}
            disabled={paymentMethod !== "cartao_credito"}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: customContract ? Math.max(1, Number(appliedTerm?.installments ?? 1)) : plan?.max_installments ?? 1 }, (_, i) => i + 1).map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n}x
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="rounded-lg border border-border bg-secondary/20 p-3 text-sm space-y-1">
        <p>
          Total: <strong>{formatCurrency(installmentPreview.total)}</strong>
        </p>
        <p>
          Parcelas (maquininha): {installmentPreview.installments}x de{" "}
          {formatCurrency(installmentPreview.parcel)}
        </p>
        <p className="text-xs text-muted-foreground">
          Meses que serão liberados:{" "}
          {months.length > 0 ? months.map(formatCoverageMonthLabel).join(", ") : "nenhum (avulso)"}
        </p>
      </div>

      <Button
        className="w-full gradient-primary text-primary-foreground"
        disabled={submitting}
        onClick={() => void confirmPayment()}
      >
        {submitting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
        {isFamily ? "Pagamento aprovado e família liberada" : "Pagamento aprovado e meses liberados"}
      </Button>
    </div>
  );
}
