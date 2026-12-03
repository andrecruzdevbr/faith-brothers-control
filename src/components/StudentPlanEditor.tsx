import { useEffect, useState } from "react";
import { Loader2, Wallet } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  CommercialTermsFields,
  commercialTermsArgs,
  loadStudentCommercialContext,
  useCommercialTermsForm,
  type StudentCommercialContext,
} from "@/components/CommercialTermsFields";
import { useToast } from "@/hooks/use-toast";
import { brazilCivilDate } from "@/lib/in-person-monthly";
import { formatPlanOptionLabel, type PlanOption } from "@/lib/plans";

type StudentPlanEditorProps = {
  studentId: string;
  academyId: string;
  currentPlanId?: string | null;
  /** Admin altera direto; professor/aluno só solicitam (fica pendente). */
  mode?: "admin" | "request";
  allowRemove?: boolean;
  onSaved?: () => void;
};

type RpcClient = {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
};

export function StudentPlanEditor(props: StudentPlanEditorProps) {
  return props.mode === "request" ? <PlanChangeRequest {...props} /> : <AdminPlanEditor {...props} />;
}

/** Administrador: mesmo formulário da aprovação (plano oficial ou personalizado, depois pagamento). */
function AdminPlanEditor({ studentId, allowRemove = true, onSaved }: StudentPlanEditorProps) {
  const { toast } = useToast();
  const [context, setContext] = useState<StudentCommercialContext | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);

  const form = useCommercialTermsForm({
    plans: context?.plans ?? [],
    isFamily: !!context?.familyGroupId,
    familyMemberCount: context?.familyMemberCount ?? null,
    initial: context?.initial ?? null,
    resetKey: studentId,
  });

  useEffect(() => {
    let cancelled = false;
    setContext(null);
    void loadStudentCommercialContext(studentId).then((loaded) => {
      if (!cancelled) setContext(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [studentId]);

  const hasCurrentPlan = !!context?.initial?.planId || context?.initial?.mode === "custom";

  const handleSave = async () => {
    if (!form.snapshot) return;
    setSaving(true);
    const db = supabase as unknown as RpcClient;
    try {
      const { error } = await db.rpc("define_student_commercial_terms", commercialTermsArgs(studentId, form.snapshot, form.notes));
      if (error) throw new Error(error.message);
      if (form.settlement === "monthly_in_person" && context?.approvedAt) {
        const { error: monthlyError } = await db.rpc("activate_in_person_monthly_enrollment", {
          _student_id: studentId,
          _today: brazilCivilDate(new Date()),
        });
        if (monthlyError) throw new Error(monthlyError.message);
      }
      toast({
        title: "Plano salvo",
        description: form.snapshot.mode === "custom"
          ? `Plano personalizado "${form.snapshot.planName}" vinculado com o valor combinado.`
          : `O aluno está vinculado ao plano ${form.snapshot.planName}.`,
      });
      onSaved?.();
    } catch (err) {
      toast({
        title: "Não foi possível salvar o plano",
        description: err instanceof Error ? err.message : "Tente novamente.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    setRemoving(true);
    const { error } = await supabase.rpc("update_student_plan", { _student_id: studentId, _plan_id: null });
    setRemoving(false);
    if (error) {
      toast({ title: "Não foi possível remover o plano", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: "Plano removido", description: "O aluno ficou sem plano vinculado." });
    onSaved?.();
  };

  if (!context) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground py-2">
        <Loader2 className="h-4 w-4 animate-spin" />
        Carregando planos...
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="rounded-lg border border-border bg-secondary/30 p-3">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Wallet className="h-4 w-4 text-primary" />
          Plano financeiro do aluno
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Alteração imediata das condições comerciais. Contratos, pagamentos e cobranças já registrados não são alterados, e o catálogo oficial permanece igual.
        </p>
      </div>

      <CommercialTermsFields form={form} idPrefix={`plan-${studentId}`} />

      <div className="flex flex-wrap gap-2">
        <Button type="button" className="min-h-11" onClick={() => void handleSave()} disabled={saving || !form.snapshot}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {saving ? "Salvando..." : "Salvar plano"}
        </Button>
        {allowRemove && hasCurrentPlan ? (
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void handleRemove()} disabled={removing}>
            {removing ? "Removendo..." : "Deixar sem plano"}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Professor: solicita a troca para um plano do catálogo; o administrador aprova. */
function PlanChangeRequest({ studentId, academyId, currentPlanId = null, onSaved }: StudentPlanEditorProps) {
  const { toast } = useToast();
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [selected, setSelected] = useState<string>(currentPlanId ?? "");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSelected(currentPlanId ?? "");
  }, [currentPlanId]);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      const { data, error } = await supabase.rpc("get_public_active_plans", {
        _academy_id: academyId,
      });

      if (error) {
        toast({
          title: "Não foi possível carregar planos",
          description: error.message,
          variant: "destructive",
        });
        setPlans([]);
      } else {
        setPlans(
          (data ?? []).map((p) => ({
            id: p.id,
            name: p.name,
            monthly_price: Number(p.monthly_price),
            training_days_per_week: p.training_days_per_week,
          })),
        );
      }
      setLoading(false);
    };
    void load();
  }, [academyId, toast]);

  const handleSave = async () => {
    if (!selected) {
      toast({
        title: "Selecione o novo plano",
        variant: "destructive",
      });
      return;
    }
    if (selected === currentPlanId) {
      toast({
        title: "O aluno já está neste plano",
        variant: "destructive",
      });
      return;
    }

    setSaving(true);
    const { error } = await supabase.rpc("request_student_plan_change", {
      _student_id: studentId,
      _requested_plan_id: selected,
    });

    if (error) {
      toast({
        title: "Não foi possível solicitar a mudança",
        description: error.message,
        variant: "destructive",
      });
    } else {
      toast({
        title: "Mudança de plano solicitada",
        description: "Aguardando aprovação do administrador.",
      });
      onSaved?.();
    }
    setSaving(false);
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground py-2">
        <Loader2 className="h-4 w-4 animate-spin" />
        Carregando planos...
      </div>
    );
  }

  if (plans.length === 0) {
    return (
      <div className="rounded-lg border border-border bg-secondary/30 p-3 text-sm text-muted-foreground">
        Cadastre um plano ativo antes de vincular.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border bg-secondary/30 p-3">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Wallet className="h-4 w-4 text-primary" />
          Solicitar mudança de plano
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          A solicitação fica pendente até o administrador aprovar. A cobrança Asaas continua no plano atual.
        </p>
      </div>

      <div className="space-y-2">
        <label className="text-sm font-medium text-foreground" htmlFor={`plan-${studentId}`}>
          Novo plano
        </label>
        <Select value={selected} onValueChange={setSelected}>
          <SelectTrigger id={`plan-${studentId}`}>
            <SelectValue placeholder="Selecione um plano" />
          </SelectTrigger>
          <SelectContent>
            {plans.map((plan) => (
              <SelectItem key={plan.id} value={plan.id}>
                {formatPlanOptionLabel(plan)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Button type="button" onClick={() => void handleSave()} disabled={saving}>
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {saving ? "Salvando..." : "Solicitar mudança"}
      </Button>
    </div>
  );
}
