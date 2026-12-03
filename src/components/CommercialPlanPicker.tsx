import { formatCurrency } from "@/lib/api";
import type { CatalogPlanRef } from "@/lib/commercial-terms";
import {
  CUSTOM_PLAN_OPTION,
  durationDetail,
  frequencyLabel,
  planCategoryLabel,
  planDurationMonths,
  planOfficialTotal,
  type PlanPickerGroup,
} from "@/lib/plan-picker";
import { cn } from "@/lib/utils";

type Props = {
  groups: PlanPickerGroup[];
  /** Id do plano oficial selecionado, `CUSTOM_PLAN_OPTION` para o personalizado ou vazio. */
  value: string;
  onChange: (value: string) => void;
  customLabel: string;
  /** Mensagem exibida quando não há plano oficial compatível. */
  emptyMessage?: string;
  /** Rótulo acessível do grupo de opções. */
  ariaLabel: string;
};

const optionClass = (selected: boolean) =>
  cn(
    "flex min-h-11 w-full min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-left text-sm transition-colors",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    selected
      ? "border-primary bg-primary/15 text-foreground"
      : "border-border bg-card text-foreground hover:bg-secondary/40",
  );

function PlanOptionDetails({ plan }: { plan: CatalogPlanRef }) {
  const category = planCategoryLabel(plan);
  return (
    <>
      <span className="min-w-0 flex-1 basis-48">
        <span className="block break-words font-medium">{plan.name}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">
          {[category, frequencyLabel(plan.training_days_per_week), `Vigência: ${durationDetail(planDurationMonths(plan))}`]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </span>
      <span className="shrink-0 font-semibold tabular-nums">{formatCurrency(planOfficialTotal(plan))}</span>
    </>
  );
}

/**
 * Lista de planos agrupada (vigência ou quantidade de integrantes) com a opção negociada ao final.
 * Não calcula preços: exibe exatamente os valores cadastrados.
 */
export function CommercialPlanPicker({ groups, value, onChange, customLabel, emptyMessage, ariaLabel }: Props) {
  const customSelected = value === CUSTOM_PLAN_OPTION;
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="min-w-0 space-y-4">
      {/* The negotiated option stays outside the scrolling catalog so it is always visible. */}
      <div className="max-h-[40vh] min-w-0 space-y-4 overflow-y-auto pr-1">
        {groups.length === 0 && emptyMessage ? (
          <p className="rounded-lg border border-border bg-secondary/30 p-3 text-sm text-muted-foreground">{emptyMessage}</p>
        ) : null}
        {groups.map((group) => (
          <section key={group.key} aria-label={group.label} className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group.label}</h3>
            <div className="space-y-2">
              {group.plans.map((plan) => {
                const selected = value === plan.id;
                return (
                  <button
                    key={plan.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-plan-id={plan.id}
                    className={optionClass(selected)}
                    onClick={() => onChange(plan.id)}
                  >
                    <PlanOptionDetails plan={plan} />
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      <section aria-label="Valor combinado" className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Condição negociada</h3>
        <button
          type="button"
          role="radio"
          aria-checked={customSelected}
          data-plan-id={CUSTOM_PLAN_OPTION}
          className={optionClass(customSelected)}
          onClick={() => onChange(CUSTOM_PLAN_OPTION)}
        >
          <span className="min-w-0 flex-1 break-words font-medium">{customLabel}</span>
        </button>
      </section>
    </div>
  );
}
