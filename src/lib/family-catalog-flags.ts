/**
 * Public family signup is cadastral. The student does not pick a prepaid plan.
 * family_plans_enabled is the academy switch. prepaid_contracts_enabled stays
 * independent and is not turned on to reveal the button.
 */
export type PublicPlanFlags = {
  family_plans_enabled?: boolean | null;
  prepaid_contracts_enabled?: boolean | null;
};

export const PUBLIC_FAMILY_CATALOG_DISABLED_MESSAGE =
  "O Plano Familiar público usa o catálogo pré-pago. Esta academia ainda não liberou essa modalidade para contratação.";

export function isPublicFamilySignupEnabled(flags: PublicPlanFlags | null | undefined): boolean {
  return !!flags?.family_plans_enabled;
}

export function familyCatalogSelectionMessage(input: {
  loading: boolean;
  catalogEnabled: boolean;
  plansCount: number;
  familyDays: number | null;
  hasSelectedPlan: boolean;
}): string | null {
  if (input.loading) return null;
  if (!input.catalogEnabled || input.plansCount === 0) {
    return PUBLIC_FAMILY_CATALOG_DISABLED_MESSAGE;
  }
  if (input.familyDays != null && !input.hasSelectedPlan) {
    return "Combinação indisponível no catálogo. Contate a academia.";
  }
  return null;
}
