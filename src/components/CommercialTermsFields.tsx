import { useEffect, useMemo, useRef, useState } from "react";
import { CommercialPlanPicker } from "@/components/CommercialPlanPicker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { formatCurrency } from "@/lib/api";
import {
  addMonths,
  buildCommercialSnapshot,
  buildCustomCommercialSnapshot,
  CUSTOM_DURATION_OPTIONS,
  isSupportedPaymentMethod,
  PAYMENT_METHOD_LABELS,
  paymentMethodsForPlan,
  type CatalogPlanRef,
  type CommercialMode,
  type CommercialSnapshot,
  type SupportedPaymentMethod,
} from "@/lib/commercial-terms";
import { settlementKind, type SettlementKind } from "@/lib/in-person-monthly";
import {
  CUSTOM_FAMILY_PLAN_LABEL,
  CUSTOM_INDIVIDUAL_PLAN_LABEL,
  CUSTOM_PLAN_OPTION,
  groupFamilyPlans,
  groupIndividualPlans,
} from "@/lib/plan-picker";

const CUSTOM_FREQUENCIES = [1, 2, 3, 5];
const PLAN_COLUMNS =
  "id, name, monthly_price, audience, category, plan_kind, duration_months, training_days_per_week, reference_monthly_price, package_total_amount, billing_mode, allows_installments, max_installments, active";

/** Condição já registrada (termo aplicado ou dados do cadastro) usada para preencher o formulário. */
export type CommercialTermsInitial = {
  mode?: string | null;
  planId?: string | null;
  planName?: string | null;
  weeklyFrequency?: number | null;
  durationMonths?: number | null;
  contractedTotal?: number | null;
  contractedMonthly?: number | null;
  paymentMethod?: string | null;
  installments?: number | null;
  startsOn?: string | null;
  dueDay?: number | null;
  notes?: string | null;
};

export type StudentCommercialContext = {
  academyId: string | null;
  plans: CatalogPlanRef[];
  familyGroupId: string | null;
  familyMemberCount: number | null;
  initial: CommercialTermsInitial | null;
  approvedAt: string | null;
  status: string | null;
  registrationAudience: string | null;
  requestedTrainingDays: number | null;
};

type TermRow = {
  mode: string | null;
  plan_id: string | null;
  plan_name_snapshot: string | null;
  weekly_frequency: number | null;
  duration_months: number | null;
  contracted_total: number | null;
  contracted_monthly: number | null;
  payment_method: string | null;
  installments: number | null;
  starts_on: string | null;
  due_day: number | null;
  notes: string | null;
};

type LooseClient = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        or: (filter: string) => {
          order: (column: string, opts: { ascending: boolean }) => {
            limit: (count: number) => Promise<{ data: TermRow[] | null }>;
          };
        };
      };
    };
  };
};

/** Plano, família e última condição aplicada do aluno (mesma base para todos os caminhos administrativos). */
export async function loadStudentCommercialContext(studentId: string): Promise<StudentCommercialContext> {
  const { data: row } = await supabase
    .from("students")
    .select("academy_id, plan_id, status, approved_at, registration_audience, requested_training_days, requested_payment_method, requested_installments, pending_family_group_id")
    .eq("id", studentId)
    .maybeSingle();
  const academyId = row?.academy_id ?? null;
  if (!row || !academyId) {
    return {
      academyId: null,
      plans: [],
      familyGroupId: null,
      familyMemberCount: null,
      initial: null,
      approvedAt: null,
      status: null,
      registrationAudience: null,
      requestedTrainingDays: null,
    };
  }

  const { data: planRows } = await supabase
    .from("plans")
    .select(PLAN_COLUMNS)
    .eq("academy_id", academyId)
    .eq("active", true)
    .order("name");
  const plans = ((planRows ?? []) as CatalogPlanRef[]).map((plan) => ({
    ...plan,
    monthly_price: Number(plan.monthly_price),
    package_total_amount: plan.package_total_amount == null ? null : Number(plan.package_total_amount),
    reference_monthly_price: plan.reference_monthly_price == null ? null : Number(plan.reference_monthly_price),
  }));

  let familyGroupId: string | null = row.pending_family_group_id ?? null;
  if (!familyGroupId) {
    const { data: membership } = await supabase
      .from("family_members")
      .select("family_group_id")
      .eq("student_id", studentId)
      .eq("status", "ativo")
      .limit(1)
      .maybeSingle();
    familyGroupId = membership?.family_group_id ?? null;
  }
  let familyMemberCount: number | null = null;
  if (familyGroupId) {
    const { count } = await supabase
      .from("family_members")
      .select("id", { count: "exact", head: true })
      .eq("family_group_id", familyGroupId)
      .in("status", ["pendente", "ativo"]);
    familyMemberCount = typeof count === "number" && count > 0 ? count : null;
  }

  const termsFilter = familyGroupId
    ? `student_id.eq.${studentId},family_group_id.eq.${familyGroupId}`
    : `student_id.eq.${studentId}`;
  const { data: terms } = await (supabase as unknown as LooseClient)
    .from("enrollment_commercial_terms")
    .select("mode, plan_id, plan_name_snapshot, weekly_frequency, duration_months, contracted_total, contracted_monthly, payment_method, installments, starts_on, due_day, notes")
    .eq("status", "applied")
    .or(termsFilter)
    .order("created_at", { ascending: false })
    .limit(1);
  const term = terms?.[0] ?? null;

  const initial: CommercialTermsInitial = term
    ? {
        mode: term.mode,
        planId: term.plan_id,
        planName: term.plan_name_snapshot,
        weeklyFrequency: term.weekly_frequency,
        durationMonths: term.duration_months,
        contractedTotal: term.contracted_total == null ? null : Number(term.contracted_total),
        contractedMonthly: term.contracted_monthly == null ? null : Number(term.contracted_monthly),
        paymentMethod: term.payment_method,
        installments: term.installments,
        startsOn: term.starts_on,
        dueDay: term.due_day,
        notes: term.notes,
      }
    : {
        mode: "official",
        planId: row.plan_id,
        weeklyFrequency: row.requested_training_days,
        paymentMethod: row.requested_payment_method,
        installments: row.requested_installments,
      };

  return {
    academyId,
    plans,
    familyGroupId,
    familyMemberCount,
    initial,
    approvedAt: row.approved_at ?? null,
    status: row.status ?? null,
    registrationAudience: row.registration_audience ?? null,
    requestedTrainingDays: row.requested_training_days ?? null,
  };
}

export function dueDateLabels(snapshot: CommercialSnapshot): string[] {
  if (!snapshot.startsOn) return [];
  const count = snapshot.recurring
    ? Math.max(1, snapshot.durationMonths)
    : Math.max(1, snapshot.installmentAmounts.length);
  const [year, month, day] = snapshot.startsOn.split("-").map(Number);
  let anchor = snapshot.startsOn;
  if (snapshot.dueDay) {
    const padded = String(snapshot.dueDay).padStart(2, "0");
    const sameMonth = `${year}-${String(month).padStart(2, "0")}-${padded}`;
    anchor = snapshot.dueDay >= day
      ? sameMonth
      : `${addMonths(`${year}-${String(month).padStart(2, "0")}-01`, 1).slice(0, 8)}${padded}`;
  }
  return Array.from({ length: count }, (_, index) => addMonths(anchor, index));
}

/** Argumentos comuns de `define_student_commercial_terms` e `approve_enrollment_with_terms`. */
export function commercialTermsArgs(studentId: string, snapshot: CommercialSnapshot, notes: string) {
  return { _student_id: studentId, ...commercialTermsPayload(snapshot, notes) };
}

/** Same arguments without the student, for registrations that create the student first. */
export function commercialTermsPayload(snapshot: CommercialSnapshot, notes: string) {
  const custom = snapshot.mode === "custom";
  return {
    _mode: snapshot.mode,
    _plan_id: snapshot.planId,
    _payment_method: snapshot.paymentMethod,
    _installments: snapshot.installments,
    _contracted_total: snapshot.contractedTotal,
    _starts_on: snapshot.startsOn,
    _due_day: snapshot.dueDay,
    _notes: notes.trim() || null,
    _plan_name: custom ? snapshot.planName : null,
    _weekly_frequency: custom ? snapshot.weeklyFrequency : null,
    _duration_months: custom ? snapshot.durationMonths : null,
  };
}

type FormOptions = {
  plans: CatalogPlanRef[];
  isFamily: boolean;
  familyMemberCount?: number | null;
  initial?: CommercialTermsInitial | null;
  /** Só a condição negociada (sem lista de planos do catálogo). */
  customOnly?: boolean;
  /** Muda para reiniciar o formulário (ex.: novo aluno aberto). */
  resetKey?: string | number | null;
};

export function useCommercialTermsForm({
  plans,
  isFamily,
  familyMemberCount = null,
  initial = null,
  customOnly = false,
  resetKey = null,
}: FormOptions) {
  const [mode, setMode] = useState<CommercialMode>(customOnly ? "custom" : "official");
  const [planId, setPlanId] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [installments, setInstallments] = useState("1");
  const [contractedTotal, setContractedTotal] = useState("");
  const [startsOn, setStartsOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [dueDay, setDueDay] = useState("10");
  const dueDayTouched = useRef(false);
  const [notes, setNotes] = useState("");
  const [customName, setCustomName] = useState("");
  const [customFrequency, setCustomFrequency] = useState("3");
  const [customDuration, setCustomDuration] = useState("6");

  useEffect(() => {
    dueDayTouched.current = false;
    const value = initial ?? {};
    const custom = customOnly || (value.mode === "custom" && !value.planId);
    setMode(custom ? "custom" : "official");
    setPlanId(!custom && value.planId ? value.planId : "");
    const method = value.paymentMethod && isSupportedPaymentMethod(value.paymentMethod) ? value.paymentMethod : "";
    setPaymentMethod(method);
    setInstallments(String(value.installments || 1));
    setStartsOn(value.startsOn || new Date().toISOString().slice(0, 10));
    if (value.dueDay) {
      dueDayTouched.current = true;
      setDueDay(String(value.dueDay));
    } else {
      setDueDay("10");
    }
    setNotes(value.notes ?? "");
    const frequency = Number(value.weeklyFrequency);
    setCustomFrequency(CUSTOM_FREQUENCIES.includes(frequency) ? String(frequency) : "3");
    const duration = Number(value.durationMonths);
    setCustomDuration(CUSTOM_DURATION_OPTIONS.some((option) => option.months === duration) ? String(duration) : "6");
    if (custom && value.mode === "custom") {
      setCustomName(value.planName ?? "");
      const amount = method === "boleto" ? value.contractedMonthly ?? value.contractedTotal : value.contractedTotal;
      setContractedTotal(amount != null && Number(amount) > 0 ? String(amount) : "");
    } else {
      setCustomName("");
      setContractedTotal("");
    }
  }, [initial, customOnly, resetKey]);

  const planGroups = useMemo(
    () => (customOnly ? [] : isFamily ? groupFamilyPlans(plans, familyMemberCount) : groupIndividualPlans(plans)),
    [customOnly, isFamily, plans, familyMemberCount],
  );
  const visiblePlans = useMemo(() => planGroups.flatMap((group) => group.plans), [planGroups]);
  const plan = visiblePlans.find((item) => item.id === planId) ?? null;
  const customValue = Number(contractedTotal.replace(",", "."));
  const conditionsReady = mode === "custom"
    ? customName.trim().length >= 3 && Number.isFinite(customValue) && customValue > 0
    : !!plan;
  const selectedOption = mode === "custom" ? CUSTOM_PLAN_OPTION : planId;

  const handlePlanOption = (value: string) => {
    if (value === CUSTOM_PLAN_OPTION) {
      setMode("custom");
      return;
    }
    setMode("official");
    setPlanId(value);
    setPaymentMethod("");
  };

  const methods: SupportedPaymentMethod[] = mode === "custom"
    ? (Object.keys(PAYMENT_METHOD_LABELS) as SupportedPaymentMethod[])
    : plan ? paymentMethodsForPlan(plan) : [];

  const draft = useMemo(() => {
    if (!conditionsReady || !paymentMethod) return { snapshot: null, error: null };
    try {
      const snapshot = mode === "custom"
        ? buildCustomCommercialSnapshot({
          planName: customName,
          weeklyFrequency: Number(customFrequency),
          durationMonths: Number(customDuration),
          paymentMethod,
          installments: Number(installments || 1),
          contractedTotal: customValue,
          startsOn,
          dueDay: dueDay ? Number(dueDay) : null,
        })
        : plan
          ? buildCommercialSnapshot({
            mode,
            plan,
            paymentMethod,
            installments: Number(installments || 1),
            startsOn,
            dueDay: dueDay ? Number(dueDay) : null,
          })
          : null;
      return { snapshot, error: null };
    } catch (err) {
      return { snapshot: null, error: err instanceof Error ? err.message : "Condições comerciais inválidas." };
    }
  }, [conditionsReady, mode, plan, paymentMethod, installments, customValue, startsOn, dueDay, customName, customFrequency, customDuration]);

  const snapshot = draft.snapshot;
  const settlement: SettlementKind | null = snapshot
    ? settlementKind({
      paymentMethod: snapshot.paymentMethod,
      billingMode: snapshot.billingMode,
      durationMonths: snapshot.durationMonths,
      installments: snapshot.installments,
    })
    : null;

  useEffect(() => {
    if (settlement === "monthly_in_person" && !dueDayTouched.current && dueDay !== "15") {
      setDueDay("15");
    }
  }, [settlement, dueDay]);

  return {
    isFamily,
    familyMemberCount,
    customOnly,
    mode,
    planGroups,
    plan,
    selectedOption,
    handlePlanOption,
    conditionsReady,
    methods,
    snapshot,
    previewError: draft.error,
    settlement,
    paymentMethod,
    setPaymentMethod,
    installments,
    setInstallments,
    contractedTotal,
    setContractedTotal,
    startsOn,
    setStartsOn,
    dueDay,
    setDueDay: (value: string) => {
      dueDayTouched.current = true;
      setDueDay(value);
    },
    notes,
    setNotes,
    customName,
    setCustomName,
    customFrequency,
    setCustomFrequency,
    customDuration,
    setCustomDuration,
  };
}

export type CommercialTermsForm = ReturnType<typeof useCommercialTermsForm>;

type FieldsProps = {
  form: CommercialTermsForm;
  /** Prefixo dos ids dos campos (vários formulários na mesma página). */
  idPrefix?: string;
  showNotes?: boolean;
};

/** Plano oficial ou personalizado, depois forma de pagamento, parcelas, início e vencimento. */
export function CommercialTermsFields({ form, idPrefix = "terms", showNotes = true }: FieldsProps) {
  const id = (name: string) => `${idPrefix}-${name}`;
  const { isFamily, familyMemberCount, snapshot, plan, mode, paymentMethod } = form;
  return (
    <div className="min-w-0 space-y-4">
      {form.customOnly ? null : (
        <div className="space-y-2">
          <Label>{isFamily ? "Plano familiar" : "Plano individual"}</Label>
          {isFamily && familyMemberCount ? (
            <p className="text-xs text-muted-foreground">
              Esta família tem {familyMemberCount} {familyMemberCount === 1 ? "integrante" : "integrantes"}: são exibidos os planos que cobrem essa quantidade.
            </p>
          ) : null}
          <CommercialPlanPicker
            groups={form.planGroups}
            value={form.selectedOption}
            onChange={form.handlePlanOption}
            customLabel={isFamily ? CUSTOM_FAMILY_PLAN_LABEL : CUSTOM_INDIVIDUAL_PLAN_LABEL}
            ariaLabel={isFamily ? "Planos familiares" : "Planos individuais"}
            emptyMessage={isFamily
              ? "Nenhum plano familiar oficial cobre esta quantidade de integrantes. Use o plano familiar personalizado."
              : "Nenhum plano individual ativo. Use o plano personalizado."}
          />
        </div>
      )}
      {mode === "custom" ? (
        <div className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-2">
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor={id("custom-name")}>Nome ou descrição do plano</Label>
            <Input id={id("custom-name")} className="min-h-11" value={form.customName} onChange={(event) => form.setCustomName(event.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={id("custom-frequency")}>Frequência semanal</Label>
            <Select value={form.customFrequency} onValueChange={form.setCustomFrequency}>
              <SelectTrigger id={id("custom-frequency")} className="min-h-11"><SelectValue /></SelectTrigger>
              <SelectContent>
                {CUSTOM_FREQUENCIES.map((days) => (
                  <SelectItem key={days} value={String(days)}>{days} {days === 1 ? "dia" : "dias"} por semana</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor={id("custom-duration")}>Vigência</Label>
            <Select value={form.customDuration} onValueChange={form.setCustomDuration}>
              <SelectTrigger id={id("custom-duration")} className="min-h-11"><SelectValue /></SelectTrigger>
              <SelectContent>
                {CUSTOM_DURATION_OPTIONS.map((option) => (
                  <SelectItem key={option.months} value={String(option.months)}>{option.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor={id("negotiated")}>{paymentMethod === "boleto" ? "Valor mensal negociado" : paymentMethod ? "Valor total negociado" : "Valor negociado"}</Label>
            <Input id={id("negotiated")} inputMode="decimal" className="min-h-11" value={form.contractedTotal} onChange={(event) => form.setContractedTotal(event.target.value)} />
            <p className="text-xs text-muted-foreground">
              Boleto: informe o valor mensal. Demais formas: valor total da vigência. O catálogo oficial não é alterado.
            </p>
          </div>
        </div>
      ) : null}
      {mode === "official" && plan ? (
        <div className="rounded-xl border border-border p-3 text-sm space-y-1">
          <p>Categoria: {plan.category || plan.audience || plan.plan_kind || "—"}</p>
          <p>Frequência semanal: {plan.training_days_per_week ?? "—"}</p>
          <p>Vigência: {plan.duration_months || 1} meses</p>
          <p>Valor oficial: {formatCurrency(Number(plan.package_total_amount || plan.monthly_price))}</p>
          <p>Referência mensal: {formatCurrency(Number(plan.reference_monthly_price || plan.monthly_price))}</p>
        </div>
      ) : null}
      {form.conditionsReady ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor={id("payment-method")}>Forma de pagamento</Label>
              <Select value={paymentMethod} onValueChange={form.setPaymentMethod}>
                <SelectTrigger id={id("payment-method")} className="min-h-11"><SelectValue placeholder="Selecione" /></SelectTrigger>
                <SelectContent>
                  {form.methods.map((method) => (
                    <SelectItem key={method} value={method}>{PAYMENT_METHOD_LABELS[method]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {paymentMethod === "cartao_credito" ? (
              <div className="space-y-1">
                <Label htmlFor={id("installments")}>Parcelas</Label>
                <Input id={id("installments")} inputMode="numeric" className="min-h-11" value={form.installments} onChange={(event) => form.setInstallments(event.target.value.replace(/\D/g, "").slice(0, 2))} />
              </div>
            ) : null}
            <div className="space-y-1">
              <Label htmlFor={id("starts-on")}>Data de início</Label>
              <Input id={id("starts-on")} type="date" className="min-h-11" value={form.startsOn} onChange={(event) => form.setStartsOn(event.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={id("due-day")}>Vencimento (dia)</Label>
              <Input id={id("due-day")} inputMode="numeric" className="min-h-11" value={form.dueDay} onChange={(event) => form.setDueDay(event.target.value.replace(/\D/g, "").slice(0, 2))} />
            </div>
          </div>
          {showNotes ? (
            <div className="space-y-1">
              <Label htmlFor={id("notes")}>Observações administrativas</Label>
              <Textarea id={id("notes")} value={form.notes} onChange={(event) => form.setNotes(event.target.value)} />
            </div>
          ) : null}
        </>
      ) : null}
      {snapshot ? (
        <div className="rounded-xl bg-secondary/40 p-3 text-sm space-y-1">
          <p>Valor contratado: <strong>{formatCurrency(snapshot.contractedTotal)}</strong></p>
          <p>Referência mensal: {formatCurrency(snapshot.contractedMonthly)}</p>
          <p>
            {snapshot.recurring
              ? "Cobrança recorrente. O pagamento não é marcado como realizado."
              : `Parcelas: ${snapshot.installmentAmounts.map((amount) => formatCurrency(amount)).join(" + ")}`}
          </p>
          <p>Vencimentos: {dueDateLabels(snapshot).join(", ") || "informe a data de início"}</p>
        </div>
      ) : null}
      {form.previewError ? <p className="text-sm text-destructive" role="alert">{form.previewError}</p> : null}
    </div>
  );
}
