import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CommercialPlanPicker } from "@/components/CommercialPlanPicker";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { formatCurrency } from "@/lib/api";
import {
  CUSTOM_FAMILY_PLAN_LABEL,
  CUSTOM_INDIVIDUAL_PLAN_LABEL,
  CUSTOM_PLAN_OPTION,
  groupFamilyPlans,
  groupIndividualPlans,
} from "@/lib/plan-picker";
import {
  addMonths,
  buildCommercialSnapshot,
  buildCustomCommercialSnapshot,
  CUSTOM_DURATION_OPTIONS,
  officialContractedTotal,
  PAYMENT_METHOD_LABELS,
  paymentMethodsForPlan,
  type CatalogPlanRef,
  type CommercialMode,
  type CommercialSnapshot,
  type SupportedPaymentMethod,
} from "@/lib/commercial-terms";
import { buildStoredConsentFromRows, consentDisplayStatus, currentConsentRow } from "@/lib/image-consent";
import { brazilCivilDate, settlementKind } from "@/lib/in-person-monthly";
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

function dueDateLabels(snapshot: CommercialSnapshot): string[] {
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

export function EnrollmentCommercialDialog({ open, student, onOpenChange, onApproved }: Props) {
  const { toast } = useToast();
  const [plans, setPlans] = useState<CatalogPlanRef[]>([]);
  const [mode, setMode] = useState<CommercialMode>("official");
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
  const [familyGroupId, setFamilyGroupId] = useState<string | null>(null);
  const [familyMemberCount, setFamilyMemberCount] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [consentLabel, setConsentLabel] = useState("SEM REGISTRO DE AUTORIZAÇÃO");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !student) return;
    setConfirming(false);
    setError(null);
    dueDayTouched.current = false;
    setMode("official");
    setPlanId("");
    setPaymentMethod("");
    setInstallments("1");
    setContractedTotal("");
    setNotes("");
    setCustomName("");
    setCustomFrequency("3");
    setCustomDuration("6");
    setFamilyMemberCount(null);
    void (async () => {
      const { data: studentRow } = await supabase
        .from("students")
        .select("academy_id, plan_id, requested_payment_method, requested_installments, contracted_total_amount, pending_family_group_id")
        .eq("id", student.id)
        .maybeSingle();
      const academyId = studentRow?.academy_id;
      if (!academyId) return;
      const { data } = await supabase
        .from("plans")
        .select("id, name, monthly_price, audience, category, plan_kind, duration_months, training_days_per_week, reference_monthly_price, package_total_amount, billing_mode, allows_installments, max_installments, active")
        .eq("academy_id", academyId)
        .eq("active", true)
        .order("name");
      const loaded = (data ?? []) as CatalogPlanRef[];
      setPlans(loaded);
      setFamilyGroupId(studentRow.pending_family_group_id);
      if (studentRow.pending_family_group_id) {
        const { count } = await supabase
          .from("family_members")
          .select("id", { count: "exact", head: true })
          .eq("family_group_id", studentRow.pending_family_group_id);
        setFamilyMemberCount(typeof count === "number" && count > 0 ? count : null);
      }
      const current = loaded.find((item) => item.id === studentRow.plan_id);
      if (current) {
        setPlanId(current.id);
        const storedTotal = Number(studentRow.contracted_total_amount);
        const catalogTotal = officialContractedTotal(current);
        if (storedTotal > 0 && Math.abs(storedTotal - catalogTotal) > 0.01) {
          setMode("custom");
          setContractedTotal(String(storedTotal));
        }
      }
      if (studentRow.requested_payment_method) setPaymentMethod(studentRow.requested_payment_method);
      if (studentRow.requested_installments) setInstallments(String(studentRow.requested_installments));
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

  const isFamily = !!familyGroupId;
  const planGroups = useMemo(
    () => (isFamily ? groupFamilyPlans(plans, familyMemberCount) : groupIndividualPlans(plans)),
    [isFamily, plans, familyMemberCount],
  );
  const visiblePlans = planGroups.flatMap((group) => group.plans);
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
  const methods = mode === "custom"
    ? (Object.keys(PAYMENT_METHOD_LABELS) as SupportedPaymentMethod[])
    : plan ? paymentMethodsForPlan(plan) : [];

  const snapshot = useMemo<CommercialSnapshot | null>(() => {
    if (!paymentMethod) return null;
    try {
      if (mode === "custom") {
        return buildCustomCommercialSnapshot({
          planName: customName,
          weeklyFrequency: Number(customFrequency),
          durationMonths: Number(customDuration),
          paymentMethod,
          installments: Number(installments || 1),
          contractedTotal: Number(contractedTotal.replace(",", ".")),
          startsOn,
          dueDay: dueDay ? Number(dueDay) : null,
        });
      }
      if (!plan) return null;
      return buildCommercialSnapshot({
        mode,
        plan,
        paymentMethod,
        installments: Number(installments || 1),
        startsOn,
        dueDay: dueDay ? Number(dueDay) : null,
      });
    } catch {
      return null;
    }
  }, [mode, plan, paymentMethod, installments, contractedTotal, startsOn, dueDay, customName, customFrequency, customDuration]);

  const settlement = snapshot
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

  const previewError = useMemo(() => {
    if (!conditionsReady || !paymentMethod) return null;
    try {
      if (mode === "custom") {
        buildCustomCommercialSnapshot({
          planName: customName,
          weeklyFrequency: Number(customFrequency),
          durationMonths: Number(customDuration),
          paymentMethod,
          installments: Number(installments || 1),
          contractedTotal: Number(contractedTotal.replace(",", ".")),
          startsOn,
          dueDay: dueDay ? Number(dueDay) : null,
        });
      } else if (plan && paymentMethod) {
        buildCommercialSnapshot({
          mode,
          plan,
          paymentMethod,
          installments: Number(installments || 1),
          startsOn,
          dueDay: dueDay ? Number(dueDay) : null,
        });
      }
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : "Condições comerciais inválidas.";
    }
  }, [conditionsReady, mode, plan, paymentMethod, installments, contractedTotal, startsOn, dueDay, customName, customFrequency, customDuration]);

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
      const { error: rpcError } = await db.rpc("approve_enrollment_with_terms", {
        _student_id: student.id,
        _mode: snapshot.mode,
        _plan_id: snapshot.planId,
        _payment_method: snapshot.paymentMethod,
        _installments: snapshot.installments,
        _contracted_total: snapshot.contractedTotal,
        _starts_on: snapshot.startsOn,
        _due_day: snapshot.dueDay,
        _notes: notes.trim() || null,
        _plan_name: snapshot.mode === "custom" ? snapshot.planName : null,
        _weekly_frequency: snapshot.mode === "custom" ? snapshot.weeklyFrequency : null,
        _duration_months: snapshot.mode === "custom" ? snapshot.durationMonths : null,
      });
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
        ) : (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>{isFamily ? "Plano familiar" : "Plano individual"}</Label>
              {isFamily && familyMemberCount ? (
                <p className="text-xs text-muted-foreground">
                  Esta família tem {familyMemberCount} {familyMemberCount === 1 ? "integrante" : "integrantes"}: são exibidos os planos que cobrem essa quantidade.
                </p>
              ) : null}
              <CommercialPlanPicker
                groups={planGroups}
                value={selectedOption}
                onChange={handlePlanOption}
                customLabel={isFamily ? CUSTOM_FAMILY_PLAN_LABEL : CUSTOM_INDIVIDUAL_PLAN_LABEL}
                ariaLabel={isFamily ? "Planos familiares" : "Planos individuais"}
                emptyMessage={isFamily
                  ? "Nenhum plano familiar oficial cobre esta quantidade de integrantes. Use o plano familiar personalizado."
                  : "Nenhum plano individual ativo. Use o plano personalizado."}
              />
            </div>
            {mode === "custom" ? (
            <div className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="custom-name">Nome ou descrição do plano</Label>
                <Input id="custom-name" className="min-h-11" value={customName} onChange={(event) => setCustomName(event.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Frequência semanal</Label>
                <Select value={customFrequency} onValueChange={setCustomFrequency}>
                  <SelectTrigger className="min-h-11"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {[1, 2, 3, 5].map((days) => (
                      <SelectItem key={days} value={String(days)}>{days} {days === 1 ? "dia" : "dias"} por semana</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Vigência</Label>
                <Select value={customDuration} onValueChange={setCustomDuration}>
                  <SelectTrigger className="min-h-11"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CUSTOM_DURATION_OPTIONS.map((option) => (
                      <SelectItem key={option.months} value={String(option.months)}>{option.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="negotiated">{paymentMethod === "boleto" ? "Valor mensal negociado" : paymentMethod ? "Valor total negociado" : "Valor negociado"}</Label>
                <Input id="negotiated" inputMode="decimal" className="min-h-11" value={contractedTotal} onChange={(event) => setContractedTotal(event.target.value)} />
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
            {conditionsReady ? (
            <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Forma de pagamento</Label>
                <Select value={paymentMethod} onValueChange={setPaymentMethod}>
                  <SelectTrigger className="min-h-11"><SelectValue placeholder="Selecione" /></SelectTrigger>
                  <SelectContent>
                    {methods.map((method) => (
                      <SelectItem key={method} value={method}>{PAYMENT_METHOD_LABELS[method]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {paymentMethod === "cartao_credito" ? (
                <div className="space-y-1">
                  <Label htmlFor="installments">Parcelas</Label>
                  <Input id="installments" inputMode="numeric" className="min-h-11" value={installments} onChange={(event) => setInstallments(event.target.value.replace(/\D/g, "").slice(0, 2))} />
                </div>
              ) : null}
              <div className="space-y-1">
                <Label htmlFor="starts-on">Data de início</Label>
                <Input id="starts-on" type="date" className="min-h-11" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="due-day">Vencimento (dia)</Label>
                <Input id="due-day" inputMode="numeric" className="min-h-11" value={dueDay} onChange={(event) => { dueDayTouched.current = true; setDueDay(event.target.value.replace(/\D/g, "").slice(0, 2)); }} />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="admin-notes">Observações administrativas</Label>
              <Textarea id="admin-notes" value={notes} onChange={(event) => setNotes(event.target.value)} />
            </div>
            </>
            ) : null}            {snapshot ? (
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
            {previewError ? <p className="text-sm text-destructive" role="alert">{previewError}</p> : null}
          </div>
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
