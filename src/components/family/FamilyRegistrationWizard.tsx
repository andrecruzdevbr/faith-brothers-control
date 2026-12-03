import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, Link2, Pencil, Plus, Trash2, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { callEdgeFunction, formatCurrency } from "@/lib/api";
import { BELTS } from "@/lib/constants";
import { isValidBrazilianWhatsapp, normalizeWhatsapp } from "@/lib/whatsapp-auth";
import { isValidTaxId, normalizeTaxId } from "@/lib/tax-id";
import {
  FAMILY_MODEL_OPTIONS,
  TRAINING_DAY_OPTIONS,
  formatPlanOptionLabel,
  parseFamilyPlanModel,
  resolveOfficialFamilyPlan,
  type FamilyPlanModel,
  type PlanOption,
} from "@/lib/plans";
import {
  PUBLIC_FAMILY_CATALOG_DISABLED_MESSAGE,
  familyCatalogSelectionMessage,
  isPublicFamilySignupEnabled,
} from "@/lib/family-catalog-flags";
import { isMinor, validateStudentBirthFields } from "@/lib/student-age";
import { ImageConsentFields, emptyImageConsentForm } from "@/components/ImageConsentFields";
import { IMAGE_CONSENT_VERSION, validateConsentSubmission } from "@/lib/image-consent";
import {
  PREPAID_PAYMENT_METHOD_LABELS,
  estimatedInstallmentAmount,
  isMachineBillingMode,
  maskTaxId,
  planDisplayTotal,
  resolveInstallments,
  type PrepaidPaymentMethod,
} from "@/lib/prepaid-contracts";
import {
  FAMILY_RELATIONSHIPS,
  PUBLIC_FAMILY_STEP_LABELS,
  buildFamilyWizardMemberPayload,
  countFamilyPractitioners,
  createEmptyMemberDraft,
  formatBeltOnlyLabel,
  nextFamilyWizardStep,
  previousFamilyWizardStep,
  validateFamilyWizardMembers,
  validatePractitionerSports,
  type FamilyWizardMemberDraft,
} from "@/lib/family-wizard";
import { supabase } from "@/integrations/supabase/client";
import { useImageConsentCollection } from "@/hooks/useImageConsentCollection";
import { CommercialTermsFields, commercialTermsPayload, useCommercialTermsForm } from "@/components/CommercialTermsFields";
import { CUSTOM_FAMILY_PLAN_LABEL } from "@/lib/plan-picker";
import { PAYMENT_METHOD_LABELS } from "@/lib/commercial-terms";
import { brazilCivilDate } from "@/lib/in-person-monthly";

type AcademyOption = {
  id: string;
  name: string;
  slug: string;
  prepaid_contracts_enabled?: boolean;
  family_plans_enabled?: boolean;
};

type SearchHit = {
  id: string;
  full_name: string;
  birth_date: string | null;
  whatsapp_masked: string;
  email_masked: string | null;
  belt: string | null;
  degrees: number | null;
  status: string;
};

type Props = {
  onBackToTypeChoice: () => void;
  /** Admin panel: cadastral approve + auth required; password generated server-side. */
  adminCreated?: boolean;
  lockedAcademyId?: string;
  onSuccess?: () => void;
};

const STEP_LABELS = [
  "Responsável financeiro",
  "Plano familiar",
  "Integrantes",
  "Pagamento",
  "Resumo",
] as const;

export function FamilyRegistrationWizard({
  onBackToTypeChoice,
  adminCreated = false,
  lockedAcademyId,
  onSuccess,
}: Props) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [academies, setAcademies] = useState<AcademyOption[]>([]);
  const [loadingAcademies, setLoadingAcademies] = useState(true);
  const [academyLoadFailed, setAcademyLoadFailed] = useState(false);
  const [academyReload, setAcademyReload] = useState(0);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(false);

  const [fullName, setFullName] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [billingTaxId, setBillingTaxId] = useState("");
  const [responsibleTrains, setResponsibleTrains] = useState<boolean | null>(null);
  const [belt, setBelt] = useState("Branca");
  const [trainingDays, setTrainingDays] = useState(3);
  const [guardianName, setGuardianName] = useState("");
  const [familyName, setFamilyName] = useState("");
  const [imageConsent, setImageConsent] = useState(emptyImageConsentForm);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [academyId, setAcademyId] = useState(lockedAcademyId ?? "");
  const collection = useImageConsentCollection(academyId);
  const [planId, setPlanId] = useState("");
  const [familyModel, setFamilyModel] = useState<FamilyPlanModel | null>(null);
  const [familyDays, setFamilyDays] = useState<(typeof TRAINING_DAY_OPTIONS)[number] | null>(null);

  const [paymentMethod, setPaymentMethod] = useState<PrepaidPaymentMethod | "">("");
  const [installments, setInstallments] = useState("1");
  const [customPlan, setCustomPlan] = useState(false);
  const customTerms = useCommercialTermsForm({
    plans: [],
    isFamily: true,
    customOnly: true,
    resetKey: adminCreated ? academyId : null,
  });
  const customSnapshot = adminCreated && customPlan ? customTerms.snapshot : null;

  const [members, setMembers] = useState<FamilyWizardMemberDraft[]>([]);
  const [memberFormOpen, setMemberFormOpen] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draftMember, setDraftMember] = useState<FamilyWizardMemberDraft>(createEmptyMemberDraft());
  const [linkMode, setLinkMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [justAddedKey, setJustAddedKey] = useState<string | null>(null);

  const selectedPlan = plans.find((p) => p.id === planId);
  const selectedAcademy = academies.find((a) => a.id === academyId);
  const familyCatalogEnabled =
    isPublicFamilySignupEnabled(selectedAcademy) || plans.length > 0;
  const familyCatalogMessage = familyCatalogSelectionMessage({
    loading: loadingPlans || loadingAcademies || !academyId,
    catalogEnabled: familyCatalogEnabled,
    plansCount: plans.length,
    familyDays,
    hasSelectedPlan: !!selectedPlan,
  });
  const familyCatalogSelectable = loadingPlans || plans.length > 0;
  const coveredPractitioners =
    (selectedPlan ? parseFamilyPlanModel(selectedPlan) : null) ?? familyModel;
  const machinePlan = isMachineBillingMode(selectedPlan?.billing_mode);
  const showGuardian = !!birthDate && isMinor(birthDate);
  const practitionerCount = countFamilyPractitioners(responsibleTrains === true, members.length);
  const totalAmount = selectedPlan ? planDisplayTotal(selectedPlan) : 0;
  const remainingSlots =
    coveredPractitioners == null
      ? null
      : Math.max(0, coveredPractitioners - (responsibleTrains === true ? 1 : 0));

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoadingAcademies(true);
      setAcademyLoadFailed(false);
      let failed = false;
      try {
        const { data, error } = await supabase.rpc("get_public_academies");
        if (cancelled) return;
        if (error) {
          failed = true;
          toast({ title: "Não foi possível carregar academias", description: error.message, variant: "destructive" });
        } else {
          const list = ((data ?? []) as AcademyOption[]).filter((a) => isPublicFamilySignupEnabled(a));
          setAcademies(list);
          if (lockedAcademyId) {
            setAcademyId(lockedAcademyId);
          } else {
            // Vínculo automático com a Faith Brothers; o backend valida novamente.
            const faith = list.find((a) => /faith/i.test(`${a.slug} ${a.name}`)) ?? (list.length === 1 ? list[0] : undefined);
            if (faith) setAcademyId(faith.id);
            else failed = true;
          }
        }
      } catch {
        if (cancelled) return;
        failed = true;
      }
      setAcademyLoadFailed(failed);
      setLoadingAcademies(false);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [toast, lockedAcademyId, academyReload]);

  /** Cadastro público: o botão só libera depois da identificação automática da academia. */
  const academyPending = !adminCreated && !academyId;

  useEffect(() => {
    setPlanId("");
    setFamilyModel(null);
    setFamilyDays(null);
    if (!academyId) {
      setPlans([]);
      return;
    }
    let cancelled = false;
    const loadPlans = async () => {
      setLoadingPlans(true);
      const { data, error } = await supabase.rpc("get_public_active_plans", {
        _academy_id: academyId,
        _audience: "familia",
      });
      if (cancelled) return;
      if (error) {
        toast({ title: "Não foi possível carregar planos", description: error.message, variant: "destructive" });
        setPlans([]);
      } else {
        setPlans(
          (data ?? []).map((p) => ({
            id: p.id,
            name: p.name,
            monthly_price: Number(p.monthly_price),
            training_days_per_week: p.training_days_per_week,
            audience: (p as PlanOption).audience ?? "familia",
            category: (p as { category?: string | null }).category ?? null,
            plan_kind: (p as PlanOption).plan_kind,
            duration_months: (p as PlanOption).duration_months ?? 1,
            reference_monthly_price: (p as PlanOption).reference_monthly_price,
            package_total_amount: (p as PlanOption).package_total_amount,
            billing_mode: (p as PlanOption).billing_mode ?? "machine_prepaid",
            allows_installments: (p as PlanOption).allows_installments ?? true,
            max_installments: (p as PlanOption).max_installments ?? 12,
            description: (p as PlanOption).description,
          })),
        );
      }
      setLoadingPlans(false);
    };
    void loadPlans();
    return () => {
      cancelled = true;
    };
  }, [academyId, toast]);

  useEffect(() => {
    if (familyModel == null || familyDays == null) {
      setPlanId("");
      return;
    }
    const hit = resolveOfficialFamilyPlan(plans, familyModel, familyDays);
    setPlanId(hit?.id ?? "");
  }, [familyModel, familyDays, plans]);

  useEffect(() => {
    if (selectedPlan?.training_days_per_week) {
      setTrainingDays(selectedPlan.training_days_per_week);
    }
  }, [selectedPlan?.id, selectedPlan?.training_days_per_week]);

  const installmentPreview = useMemo(() => {
    if (!machinePlan || !selectedPlan || !paymentMethod) return null;
    const resolved = resolveInstallments({
      paymentMethod,
      requestedInstallments: Number(installments || 1),
      allowsInstallments: !!selectedPlan.allows_installments,
      maxInstallments: selectedPlan.max_installments ?? 1,
    });
    return {
      installments: resolved.installments,
      error: resolved.error,
      parcel: estimatedInstallmentAmount(totalAmount, resolved.installments),
    };
  }, [machinePlan, selectedPlan, paymentMethod, installments, totalAmount]);

  const validateStepResponsible = (): string | null => {
    if (fullName.trim().length < 3) return "Informe o nome completo do responsável financeiro.";
    if (!adminCreated && !academyId) return "Carregando...";
    if (!isValidBrazilianWhatsapp(whatsapp)) return "WhatsApp do responsável inválido (11 dígitos).";
    if (!birthDate) return "Informe a data de nascimento.";
    const birthError = validateStudentBirthFields({ birthDate, guardianName });
    if (birthError) return birthError;
    if (!isValidTaxId(billingTaxId)) return "CPF/CNPJ de cobrança inválido.";
    if (responsibleTrains === null) return "Informe se o responsável financeiro também vai treinar.";
    if (responsibleTrains) {
      const sports = validatePractitionerSports({
        belt,
        degrees: 0,
        trainingDays,
        label: "responsável",
        requireFrequency: adminCreated,
      });
      if (sports) return sports;
    }
    if (!adminCreated) {
      if (password.length < 8) return "A senha precisa ter pelo menos 8 caracteres.";
      if (password !== confirmPassword) return "As senhas não conferem.";
    }
    return null;
  };

  const validateStepPlan = (): string | null => {
    if (!academyId) return "Selecione a academia.";
    if (!adminCreated) return null;
    if (customPlan) return null;
    if (familyModel == null) return "Escolha o modelo do Plano Familiar (1, 2 ou 3).";
    if (familyDays == null) return "Escolha quantos dias por semana.";
    if (!planId || !selectedPlan) {
      if (loadingPlans) return "Carregando planos familiares...";
      return familyCatalogSelectionMessage({
        loading: false,
        catalogEnabled: familyCatalogEnabled,
        plansCount: plans.length,
        familyDays,
        hasSelectedPlan: false,
      }) ?? "Plano oficial não encontrado para esta combinação. Contate a academia.";
    }
    if ((selectedPlan.audience ?? "").toLowerCase() !== "familia") {
      return "Selecione um plano do catálogo familiar oficial.";
    }
    return null;
  };

  const validateStepMembers = (): string | null => {
    const check = validateFamilyWizardMembers(members, {
      responsibleTrains,
      financialResponsibleName: fullName,
      expectedPractitionerCount: adminCreated && !customPlan ? coveredPractitioners ?? undefined : undefined,
      requireFrequency: adminCreated,
      requireImageConsent: !adminCreated && collection.data === true,
      requireOwnGuardian: !adminCreated,
    });
    if (check.ok === false) return check.error;
    return null;
  };

  const validateStepPayment = (): string | null => {
    if (!adminCreated) return null;
    if (customPlan) {
      return customTerms.snapshot ? null : customTerms.previewError ?? "Informe o valor combinado e a forma de pagamento.";
    }
    if (machinePlan && !paymentMethod) return "Selecione a forma de pagamento.";
    if (installmentPreview?.error) return installmentPreview.error;
    return null;
  };

  /** Responsáveis já informados neste cadastro, para reutilizar em outros menores. */
  const knownGuardianNames = (excludeKey?: string): string[] => {
    const names = [
      !isMinor(birthDate || "2000-01-01") ? fullName.trim() : "",
      showGuardian ? guardianName.trim() : "",
      ...members
        .filter((m) => m.key !== excludeKey && m.mode !== "link" && !!m.birthDate && isMinor(m.birthDate))
        .map((m) => m.guardianName.trim()),
    ];
    return Array.from(new Set(names.filter((name) => name.length >= 3)));
  };

  const openNewMember = () => {
    if (remainingSlots != null && members.length >= remainingSlots) {
      toast({
        title: `Este plano cobre ${coveredPractitioners} praticante(s). Remova alguém ou altere o plano.`,
        variant: "destructive",
      });
      return;
    }
    setLinkMode(false);
    setEditingKey(null);
    setDraftMember(createEmptyMemberDraft(selectedPlan?.training_days_per_week ?? 3));
    setMemberFormOpen(true);
    setSearchHits([]);
    setSearchQuery("");
  };

  const openLinkMember = () => {
    if (remainingSlots != null && members.length >= remainingSlots) {
      toast({
        title: `Este plano cobre ${coveredPractitioners} praticante(s). Remova alguém ou altere o plano.`,
        variant: "destructive",
      });
      return;
    }
    setLinkMode(true);
    setEditingKey(null);
    setDraftMember({ ...createEmptyMemberDraft(selectedPlan?.training_days_per_week ?? 3), mode: "link" });
    setMemberFormOpen(true);
    setSearchHits([]);
    setSearchQuery("");
  };

  const openEditMember = (member: FamilyWizardMemberDraft) => {
    setLinkMode(member.mode === "link");
    setEditingKey(member.key);
    setDraftMember({ ...member });
    setMemberFormOpen(true);
    setSearchHits([]);
    setSearchQuery("");
  };

  const saveMemberDraft = () => {
    if (linkMode) {
      if (!draftMember.existingStudentId) {
        toast({ title: "Selecione um aluno na busca", variant: "destructive" });
        return;
      }
      const sports = validatePractitionerSports({
        belt: draftMember.belt || "Branca",
        degrees: 0,
        trainingDays: draftMember.trainingDays,
      });
      if (sports) {
        toast({ title: sports, variant: "destructive" });
        return;
      }
    } else {
      const check = validateFamilyWizardMembers([{ ...draftMember, mode: "new" }], {
        responsibleTrains: true,
        financialResponsibleName: fullName,
        requireFrequency: adminCreated,
        requireImageConsent: !adminCreated && collection.data === true,
        requireOwnGuardian: !adminCreated,
      });
      if (check.ok === false) {
        toast({ title: check.error, variant: "destructive" });
        return;
      }
    }

    const saved: FamilyWizardMemberDraft = {
      ...draftMember,
      mode: linkMode ? "link" : "new",
    };

    setMembers((prev) => {
      if (editingKey) {
        return prev.map((m) => (m.key === editingKey ? saved : m));
      }
      return [...prev, saved];
    });
    setJustAddedKey(saved.key);
    setMemberFormOpen(false);
    setEditingKey(null);
  };

  const runSearch = async () => {
    if (!academyId) {
      toast({ title: "Selecione a academia na etapa do plano", variant: "destructive" });
      return;
    }
    setSearching(true);
    try {
      const data = await callEdgeFunction<{ students: SearchHit[] }>(
        "register-student",
        { action: "search_students", academy_id: academyId, query: searchQuery },
        { requireAuth: adminCreated },
      );
      setSearchHits(data.students ?? []);
    } catch (err) {
      toast({
        title: "Busca falhou",
        description: err instanceof Error ? err.message : "Tente novamente",
        variant: "destructive",
      });
    } finally {
      setSearching(false);
    }
  };

  const submit = async () => {
    if (!adminCreated && (collection.data === undefined || collection.isError)) {
      toast({ title: "Não foi possível verificar a configuração de autorização de imagem.", variant: "destructive" });
      return;
    }
    const err1 = validateStepResponsible();
    if (err1) {
      toast({ title: err1, variant: "destructive" });
      setStep(0);
      return;
    }
    const err2 = validateStepPlan();
    if (err2) {
      toast({ title: err2, variant: "destructive" });
      setStep(1);
      return;
    }
    const err3 = validateStepMembers();
    if (err3) {
      toast({ title: err3, variant: "destructive" });
      setStep(2);
      return;
    }
    const err4 = validateStepPayment();
    if (err4) {
      toast({ title: err4, variant: "destructive" });
      setStep(3);
      return;
    }

    let resolvedInstallments = 1;
    if (!customSnapshot && machinePlan && paymentMethod && selectedPlan) {
      const resolved = resolveInstallments({
        paymentMethod,
        requestedInstallments: Number(installments || 1),
        allowsInstallments: !!selectedPlan.allows_installments,
        maxInstallments: selectedPlan.max_installments ?? 1,
      });
      if (resolved.error) {
        toast({ title: resolved.error, variant: "destructive" });
        return;
      }
      resolvedInstallments = resolved.installments;
    }

    if (!adminCreated && responsibleTrains && collection.data === true) {
      const consentError = validateConsentSubmission({
        birthDate,
        readConfirmed: imageConsent.readConfirmed,
        decision: imageConsent.decision,
        termVersion: IMAGE_CONSENT_VERSION,
        actorRole: isMinor(birthDate) ? "responsavel" : "aluno",
        legalAuthorityConfirmed: imageConsent.legalAuthorityConfirmed,
      });
      if (consentError) {
        toast({ title: consentError, variant: "destructive" });
        return;
      }
    }

    setSubmitting(true);
    try {
      const result = await callEdgeFunction<{
        notify_student_id?: string | null;
        commercial_terms_error?: string | null;
      }>(
        "register-student",
        {
          contract_type: "familiar",
          family_mode: "wizard",
          admin_created: adminCreated || undefined,
          full_name: fullName.trim(),
          whatsapp: normalizeWhatsapp(whatsapp),
          ...(adminCreated ? {} : { password }),
          academy_id: academyId,
          plan_id: adminCreated && !customSnapshot ? planId : null,
          birth_date: birthDate,
          guardian_name: isMinor(birthDate) ? guardianName.trim() || null : null,
          billing_tax_id: normalizeTaxId(billingTaxId),
          payment_method: adminCreated && !customSnapshot && machinePlan ? paymentMethod : null,
          installments: adminCreated && !customSnapshot && machinePlan ? resolvedInstallments : null,
          ...(customSnapshot ? { commercial_terms: commercialTermsPayload(customSnapshot, customTerms.notes) } : {}),
          financial_responsible_email: null,
          financial_responsible_name: fullName.trim(),
          financial_responsible_phone: normalizeWhatsapp(whatsapp),
          family_name: familyName.trim() || `Família ${fullName.trim()}`,
          responsible_trains: responsibleTrains === true,
          belt: responsibleTrains ? belt : null,
          degrees: responsibleTrains ? 0 : null,
          responsible_weekly_frequency: adminCreated && responsibleTrains ? trainingDays : null,
          members: buildFamilyWizardMemberPayload(members, fullName, { ownGuardian: !adminCreated }).map((member) => {
            if (collection.data === true && !adminCreated) return member;
            const { image_consent: _ignored, ...withoutConsent } = member;
            return withoutConsent;
          }),
          ...(!adminCreated && responsibleTrains && collection.data === true ? {
            image_consent: {
              read_confirmed: true,
              decision: imageConsent.decision,
              term_version: IMAGE_CONSENT_VERSION,
              actor_name: isMinor(birthDate) ? guardianName.trim() : fullName.trim(),
              actor_role: isMinor(birthDate) ? "responsavel" : "aluno",
              relationship: isMinor(birthDate) ? "responsável legal" : null,
              document: null,
              contact: normalizeWhatsapp(whatsapp),
              legal_authority_confirmed: isMinor(birthDate) ? imageConsent.legalAuthorityConfirmed : false,
            },
          } : {}),
        },
        { requireAuth: adminCreated },
      );
      if (adminCreated) {
        if (result.commercial_terms_error) {
          toast({
            title: "Família cadastrada sem plano",
            description: `As condições não foram aplicadas: ${result.commercial_terms_error}. Use “Vincular plano”.`,
            variant: "destructive",
          });
        } else {
          if (customSnapshot && customTerms.settlement === "monthly_in_person" && result.notify_student_id) {
            const { error } = await (supabase as unknown as {
              rpc: (fn: string, args: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
            }).rpc("activate_in_person_monthly_enrollment", {
              _student_id: result.notify_student_id,
              _today: brazilCivilDate(new Date()),
            });
            if (error) throw new Error(error.message);
          }
          toast({
            title: "Família cadastrada",
            description:
              "Cadastro aprovado cadastralmente. Pagamento (se houver) continua em etapa separada.",
          });
        }
        onSuccess?.();
      } else {
        toast({
          title: "Cadastro realizado",
          description:
            "Seu cadastro foi realizado com sucesso! A administração da Faith Brothers entrará em contato para definir seu plano e as condições de pagamento.",
        });
        navigate("/login", { replace: true });
      }
    } catch (err) {
      toast({
        title: "Não foi possível enviar o cadastro",
        description: err instanceof Error ? err.message : "Tente novamente.",
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const goNext = () => {
    if (step === 0) {
      const err = validateStepResponsible();
      if (err) {
        toast({ title: err, variant: "destructive" });
        return;
      }
    }
    if (step === 1) {
      const err = validateStepPlan();
      if (err) {
        toast({ title: err, variant: "destructive" });
        return;
      }
    }
    if (step === 2) {
      const err = validateStepMembers();
      if (err) {
        toast({ title: err, variant: "destructive" });
        return;
      }
      if (memberFormOpen) {
        toast({ title: "Salve ou cancele o formulário do integrante antes de continuar.", variant: "destructive" });
        return;
      }
    }
    if (step === 3) {
      const err = validateStepPayment();
      if (err) {
        toast({ title: err, variant: "destructive" });
        return;
      }
    }
    setStep((current) => nextFamilyWizardStep(current, adminCreated));
  };

  const sportsFields = (
    prefix: string,
    values: { belt: string; trainingDays: number },
    onChange: (patch: Partial<{ belt: string; trainingDays: number }>) => void,
  ) => (
    <>
      <div className="space-y-1.5">
        <Label>Faixa atual</Label>
        <Select value={values.belt} onValueChange={(v) => onChange({ belt: v })}>
          <SelectTrigger>
            <SelectValue placeholder="Selecione a faixa" />
          </SelectTrigger>
          <SelectContent>
            {BELTS.map((b) => (
              <SelectItem key={`${prefix}-${b}`} value={b}>
                {b}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {adminCreated ? (
      <div className="space-y-1.5">
        <Label>Frequência semanal</Label>
        <Select
          value={String(values.trainingDays)}
          onValueChange={(v) => onChange({ trainingDays: Number(v) })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <SelectItem key={`${prefix}-freq-${n}`} value={String(n)}>
                {n}x / semana
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      ) : null}
    </>
  );

  const visibleSteps = adminCreated ? [...STEP_LABELS] : [...PUBLIC_FAMILY_STEP_LABELS];
  const visibleIndex = adminCreated ? step : step >= 4 ? 2 : step >= 2 ? 1 : 0;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <p className="text-sm font-medium">
          Etapa {visibleIndex + 1} de {visibleSteps.length}
        </p>
        <p className="text-xs text-muted-foreground">{visibleSteps[visibleIndex]}</p>
        <div className="h-1.5 w-full rounded-full bg-secondary overflow-hidden">
          <div
            className="h-full bg-primary transition-all"
            style={{ width: `${((visibleIndex + 1) / visibleSteps.length) * 100}%` }}
          />
        </div>
      </div>

      {step === 0 ? (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            O WhatsApp informado será o único número obrigatório da família (confirmação, contrato,
            cobranças e comunicações). O CPF/CNPJ de cobrança pertence somente ao responsável.
          </p>
          <div className="space-y-1.5">
            <Input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Nome completo" />
          </div>
          <div className="space-y-1.5">
            <Label>WhatsApp</Label>
            <Input
              inputMode="numeric"
              maxLength={11}
              value={whatsapp}
              onChange={(e) => setWhatsapp(e.target.value.replace(/\D/g, "").slice(0, 11))}
              placeholder="31999999999"
            />
          </div>
          <div className="space-y-1.5">
            <Label>Data de nascimento</Label>
            <Input
              type="date"
              max={new Date().toISOString().slice(0, 10)}
              value={birthDate}
              onChange={(e) => setBirthDate(e.target.value)}
            />
          </div>
          {showGuardian ? (
            <div className="space-y-1.5">
              <Label>Nome completo do responsável legal *</Label>
              <Input value={guardianName} onChange={(e) => setGuardianName(e.target.value)} />
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label>CPF ou CNPJ de cobrança</Label>
            <Input
              inputMode="numeric"
              value={billingTaxId}
              onChange={(e) => setBillingTaxId(e.target.value.replace(/\D/g, "").slice(0, 14))}
              placeholder="Somente números"
            />
          </div>
          <div className="space-y-1.5">
            <Label>Nome do grupo familiar (opcional)</Label>
            <Input
              value={familyName}
              onChange={(e) => setFamilyName(e.target.value)}
              placeholder="Ex.: Família Silva"
            />
          </div>
          <div className="space-y-2 rounded-xl border border-border p-3">
            <Label>O responsável financeiro também vai treinar?</Label>
            <div className="flex gap-2">
              <Button
                type="button"
                variant={responsibleTrains === true ? "default" : "outline"}
                className="flex-1"
                onClick={() => setResponsibleTrains(true)}
              >
                Sim
              </Button>
              <Button
                type="button"
                variant={responsibleTrains === false ? "default" : "outline"}
                className="flex-1"
                onClick={() => setResponsibleTrains(false)}
              >
                Não
              </Button>
            </div>
          </div>
          {responsibleTrains ? (
            <div className="space-y-3 rounded-xl border border-border p-3">
              <p className="text-sm font-medium">Dados esportivos do responsável</p>
              {sportsFields("resp", { belt, trainingDays }, (patch) => {
                if (patch.belt != null) setBelt(patch.belt);
                if (patch.trainingDays != null) setTrainingDays(patch.trainingDays);
              })}
            </div>
          ) : null}
          {!adminCreated ? (
            <>
              <div className="space-y-1.5">
                <Label>Senha de acesso</Label>
                <PasswordInput
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Confirmar senha</Label>
                <PasswordInput
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                />
              </div>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">
              Acesso: senha gerada no servidor. O responsável usa “Esqueci minha senha”.
            </p>
          )}
        </div>
      ) : null}

      {step === 1 ? (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Academia</Label>
            <Select
              value={academyId || undefined}
              onValueChange={setAcademyId}
              disabled={loadingAcademies || !!lockedAcademyId}
            >
              <SelectTrigger>
                <SelectValue placeholder={loadingAcademies ? "Carregando..." : "Selecione"} />
              </SelectTrigger>
              <SelectContent>
                {academies.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {!adminCreated ? null : customPlan ? (
            <div className="rounded-xl border border-border p-4 space-y-2">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Plano selecionado</p>
              <p className="font-medium">{CUSTOM_FAMILY_PLAN_LABEL}</p>
              <p className="text-sm text-muted-foreground">
                Valor combinado, frequência e vigência são definidos na etapa de pagamento.
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => setCustomPlan(false)}>
                Alterar plano
              </Button>
            </div>
          ) : selectedPlan && familyModel != null && familyDays != null ? (
            <div className="rounded-xl border border-border p-4 space-y-2">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Plano selecionado</p>
              <p className="font-medium">Plano Familiar {familyModel}</p>
              <p className="text-sm text-muted-foreground">
                {familyDays === 1 ? "1 dia por semana" : `${familyDays} dias por semana`}
              </p>
              <p className="text-lg font-semibold">{formatCurrency(totalAmount)}</p>
              <p className="text-xs text-muted-foreground">
                Valor do pacote familiar (não multiplica por integrante).
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setFamilyModel(null);
                  setFamilyDays(null);
                  setPlanId("");
                }}
              >
                Alterar plano
              </Button>
            </div>
          ) : (
            <>
              {academyId && !familyCatalogSelectable ? (
                <p className="text-sm text-destructive">
                  {familyCatalogMessage ?? PUBLIC_FAMILY_CATALOG_DISABLED_MESSAGE}
                </p>
              ) : (
                <>
              <div className="space-y-2">
                <Label>Qual Plano Familiar deseja contratar?</Label>
                <div className="grid gap-2">
                  {FAMILY_MODEL_OPTIONS.map((opt) => (
                    <button
                      key={opt.model}
                      type="button"
                      disabled={!academyId || loadingPlans || !familyCatalogSelectable}
                      onClick={() => {
                        setFamilyModel(opt.model);
                        setFamilyDays(null);
                      }}
                      className={`rounded-xl border px-4 py-3 text-left transition-colors ${
                        familyModel === opt.model
                          ? "border-primary bg-primary/5"
                          : "border-border hover:border-primary/40"
                      }`}
                    >
                      <p className="font-medium">{opt.label}</p>
                      <p className="text-sm text-muted-foreground">{opt.subtitle}</p>
                    </button>
                  ))}
                </div>
              </div>

              {familyModel != null ? (
                <div className="space-y-2">
                  <Label>Quantos dias por semana?</Label>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {TRAINING_DAY_OPTIONS.map((days) => (
                      <button
                        key={days}
                        type="button"
                        disabled={loadingPlans || !familyCatalogSelectable}
                        onClick={() => setFamilyDays(days)}
                        className={`rounded-xl border px-3 py-3 text-center transition-colors ${
                          familyDays === days
                            ? "border-primary bg-primary/5"
                            : "border-border hover:border-primary/40"
                        }`}
                      >
                        <p className="font-medium">{days === 1 ? "1 dia" : `${days} dias`}</p>
                      </button>
                    ))}
                  </div>
                  {familyCatalogMessage && familyDays != null ? (
                    <p className="text-sm text-destructive">{familyCatalogMessage}</p>
                  ) : null}
                </div>
              ) : null}
                </>
              )}
              {adminCreated ? (
                <div className="space-y-2">
                  <Label>Condição negociada</Label>
                  <button
                    type="button"
                    disabled={!academyId}
                    onClick={() => {
                      setCustomPlan(true);
                      setFamilyModel(null);
                      setFamilyDays(null);
                      setPlanId("");
                    }}
                    className="w-full rounded-xl border border-border px-4 py-3 text-left transition-colors hover:border-primary/40"
                  >
                    <p className="font-medium">{CUSTOM_FAMILY_PLAN_LABEL}</p>
                    <p className="text-sm text-muted-foreground">
                      Valor combinado fora do catálogo oficial.
                    </p>
                  </button>
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {step === 2 ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-secondary/20 p-4 space-y-2">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Responsável financeiro</p>
            <p className="font-medium flex items-center gap-2">
              <Check className="h-4 w-4 text-success" /> {fullName || "—"}
            </p>
            <p className="text-sm text-muted-foreground">
              {responsibleTrains
                ? `Treina · ${formatBeltOnlyLabel(belt)}${adminCreated ? ` · ${trainingDays}x/sem` : ""}`
                : "Não treina (apenas responsável financeiro)"}
            </p>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium">Integrantes</p>
            {coveredPractitioners != null ? (
              <p className="text-xs text-muted-foreground">
                Plano Familiar {coveredPractitioners}: {practitionerCount}/{coveredPractitioners}{" "}
                praticante(s)
                {responsibleTrains
                  ? " (responsável treina + integrantes)"
                  : " (somente integrantes; responsável não treina)"}
                {remainingSlots === 0 ? " — vagas preenchidas." : remainingSlots != null ? ` — faltam ${remainingSlots}.` : ""}
              </p>
            ) : null}
            {members.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {coveredPractitioners === 1 && responsibleTrains
                  ? "Nenhum integrante adicional necessário para o Plano Familiar 1."
                  : "Nenhum integrante adicionado ainda."}
              </p>
            ) : (
              <ul className="space-y-2">
                {members.map((m) => (
                  <li
                    key={m.key}
                    className={`rounded-lg border p-3 text-sm space-y-2 ${
                      justAddedKey === m.key ? "border-success bg-success/5" : "border-border"
                    }`}
                  >
                    {justAddedKey === m.key ? (
                      <p className="text-xs text-success font-medium">Integrante adicionado</p>
                    ) : null}
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-medium flex items-center gap-1">
                          <User className="h-3.5 w-3.5" />
                          {m.fullName || "Aluno vinculado"}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {m.birthDate ? `Nasc. ${m.birthDate} · ` : ""}
                          {formatBeltOnlyLabel(m.belt || "Branca")}
                          {adminCreated ? ` · ${m.trainingDays}x/sem` : ""}
                          {m.relationship ? ` · ${m.relationship}` : ""}
                          {m.mode === "link" ? " · vinculado" : ""}
                        </p>
                      </div>
                      <div className="flex gap-1">
                        <Button type="button" size="icon" variant="ghost" onClick={() => openEditMember(m)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          onClick={() => setMembers((prev) => prev.filter((x) => x.key !== m.key))}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {!memberFormOpen ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button type="button" variant="outline" className="flex-1" onClick={openNewMember}>
                <Plus className="h-4 w-4 mr-1" />{" "}
                {members.length ? "Adicionar outro integrante" : "Adicionar integrante"}
              </Button>
              {adminCreated ? (
                <Button type="button" variant="outline" className="flex-1" onClick={openLinkMember}>
                  <Link2 className="h-4 w-4 mr-1" /> Vincular aluno já existente
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="rounded-xl border border-border p-4 space-y-3">
              <p className="text-sm font-medium">
                {linkMode ? "Vincular aluno já existente" : editingKey ? "Editar integrante" : "Novo integrante"}
              </p>
              {linkMode ? (
                <>
                  <div className="flex gap-2">
                    <Input
                      placeholder="Nome, data de nascimento ou ID"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                    <Button type="button" onClick={() => void runSearch()} disabled={searching}>
                      Buscar
                    </Button>
                  </div>
                  <ul className="space-y-1 max-h-40 overflow-y-auto">
                    {searchHits.map((hit) => (
                      <li key={hit.id}>
                        <button
                          type="button"
                          className={`w-full text-left rounded-md border px-3 py-2 text-sm ${
                            draftMember.existingStudentId === hit.id
                              ? "border-primary bg-primary/5"
                              : "border-border"
                          }`}
                          onClick={() =>
                            setDraftMember((d) => ({
                              ...d,
                              mode: "link",
                              existingStudentId: hit.id,
                              fullName: hit.full_name,
                              birthDate: hit.birth_date ?? "",
                              belt: hit.belt || d.belt || "Branca",
                              degrees: 0,
                            }))
                          }
                        >
                          {hit.full_name}
                          {hit.birth_date ? ` · nasc. ${hit.birth_date}` : ""}
                          {hit.belt ? ` · ${hit.belt}` : ""}
                        </button>
                      </li>
                    ))}
                  </ul>
                  {draftMember.existingStudentId ? (
                    <div className="space-y-3">
                      <p className="text-xs text-muted-foreground">
                        Faixa atual será preservada (
                        {formatBeltOnlyLabel(draftMember.belt || "Branca")}
                        ). Graus não são solicitados no cadastro. Informe apenas frequência neste contrato e parentesco.
                      </p>
                      <div className="space-y-1.5">
                        <Label>Frequência semanal</Label>
                        <Select
                          value={String(draftMember.trainingDays)}
                          onValueChange={(v) =>
                            setDraftMember((d) => ({ ...d, trainingDays: Number(v) }))
                          }
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                              <SelectItem key={`link-freq-${n}`} value={String(n)}>
                                {n}x / semana
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label>Parentesco</Label>
                        <Select
                          value={draftMember.relationship}
                          onValueChange={(v) => setDraftMember((d) => ({ ...d, relationship: v }))}
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {FAMILY_RELATIONSHIPS.map((r) => (
                              <SelectItem key={r} value={r}>
                                {r}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  ) : null}
                </>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <Label>Nome completo</Label>
                    <Input
                      value={draftMember.fullName}
                      onChange={(e) => setDraftMember((d) => ({ ...d, fullName: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Data de nascimento</Label>
                    <Input
                      type="date"
                      value={draftMember.birthDate}
                      onChange={(e) => setDraftMember((d) => ({ ...d, birthDate: e.target.value }))}
                    />
                  </div>
                  {draftMember.birthDate && isMinor(draftMember.birthDate) ? (
                    adminCreated ? (
                      <p className="text-xs text-muted-foreground rounded-md border border-border bg-secondary/40 p-2">
                        Responsável legal: <span className="font-medium">{fullName.trim() || "—"}</span>
                        {" "}(o responsável financeiro deste cadastro).
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        <Label>Nome completo do responsável legal *</Label>
                        <Input
                          autoComplete="name"
                          value={draftMember.guardianName}
                          onChange={(e) => setDraftMember((d) => ({ ...d, guardianName: e.target.value }))}
                        />
                        {knownGuardianNames(draftMember.key).length > 0 ? (
                          <div className="flex flex-wrap gap-2">
                            {knownGuardianNames(draftMember.key).map((name) => (
                              <Button
                                key={name}
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => setDraftMember((d) => ({ ...d, guardianName: name }))}
                              >
                                Usar {name}
                              </Button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    )
                  ) : null}
                  {sportsFields("new", draftMember, (patch) =>
                    setDraftMember((d) => ({ ...d, ...patch })),
                  )}
                  <div className="space-y-1.5">
                    <Label>Parentesco</Label>
                    <Select
                      value={draftMember.relationship}
                      onValueChange={(v) => setDraftMember((d) => ({ ...d, relationship: v }))}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {FAMILY_RELATIONSHIPS.map((r) => (
                          <SelectItem key={r} value={r}>
                            {r}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Observações (opcional)</Label>
                    <Textarea
                      value={draftMember.notes}
                      onChange={(e) => setDraftMember((d) => ({ ...d, notes: e.target.value }))}
                      rows={2}
                    />
                  </div>
                  {adminCreated ? (
                    <p className="text-xs text-muted-foreground">
                      WhatsApp e CPF/CNPJ de cobrança ficam com o responsável financeiro.
                    </p>
                  ) : null}
                  {!adminCreated && collection.data === true && !!draftMember.birthDate ? (
                    <ImageConsentFields
                      birthDate={draftMember.birthDate}
                      value={draftMember.imageConsent ?? emptyImageConsentForm()}
                      onChange={(value) => setDraftMember((current) => ({ ...current, imageConsent: value }))}
                    />
                  ) : null}
                </>
              )}
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  className="flex-1"
                  onClick={() => {
                    setMemberFormOpen(false);
                    setEditingKey(null);
                  }}
                >
                  Cancelar
                </Button>
                <Button type="button" className="flex-1" onClick={saveMemberDraft}>
                  {editingKey ? "Salvar alterações" : "Salvar integrante"}
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {step === 3 ? (
        <div className="space-y-3">
          {adminCreated ? (
          <>
          <p className="text-xs text-muted-foreground">
            Apenas o responsável financeiro informa os dados de pagamento. No cartão de crédito, as
            parcelas são apenas metadados da maquininha.
          </p>
          <p className="text-sm">
            <span className="text-muted-foreground">CPF/CNPJ cobrança:</span> {maskTaxId(billingTaxId)}
          </p>
          <p className="text-sm">
            <span className="text-muted-foreground">WhatsApp:</span> {whatsapp}
          </p>
          {customPlan ? (
            <CommercialTermsFields form={customTerms} idPrefix="family-wizard" />
          ) : machinePlan ? (
            <>
              <div className="space-y-1.5">
                <Label>Forma de pagamento</Label>
                <Select
                  value={paymentMethod || undefined}
                  onValueChange={(v) => setPaymentMethod(v as PrepaidPaymentMethod)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione" />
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
              {paymentMethod === "cartao_credito" && selectedPlan?.allows_installments ? (
                <div className="space-y-1.5">
                  <Label>Quantidade de parcelas</Label>
                  <Select value={installments} onValueChange={setInstallments}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Array.from({ length: selectedPlan.max_installments ?? 1 }, (_, i) => i + 1).map(
                        (n) => (
                          <SelectItem key={n} value={String(n)}>
                            {n}x
                          </SelectItem>
                        ),
                      )}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
              {installmentPreview && paymentMethod ? (
                <p className="text-sm text-muted-foreground">
                  Total {formatCurrency(totalAmount)}
                  {paymentMethod === "cartao_credito"
                    ? ` · ${installmentPreview.installments}x de ${formatCurrency(installmentPreview.parcel)}`
                    : ""}
                </p>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Este plano não exige forma de pagamento antecipada nesta etapa.
            </p>
          )}
          </>
          ) : null}
        </div>
      ) : null}

      {step === 4 ? (
        <div className="space-y-3 text-sm">
          <p className="font-medium text-base">Resumo do cadastro familiar</p>
          {!adminCreated && collection.isError ? <p role="alert">Não foi possível verificar a configuração de autorização de imagem. Recarregue a página.</p> : null}
          {!adminCreated && responsibleTrains && collection.data === true ? (
            <ImageConsentFields birthDate={birthDate} value={imageConsent} onChange={setImageConsent} />
          ) : null}
          <p>
            <span className="text-muted-foreground">Família:</span>{" "}
            {familyName.trim() || `Família ${fullName}`}
          </p>
          <p>
            <span className="text-muted-foreground">Responsável financeiro:</span> {fullName}
          </p>
          <p>
            <span className="text-muted-foreground">CPF/CNPJ cobrança:</span> {maskTaxId(billingTaxId)}
          </p>
          <p>
            <span className="text-muted-foreground">WhatsApp:</span> {whatsapp}
          </p>
          {adminCreated ? (
          <p>
            <span className="text-muted-foreground">Plano:</span>{" "}
            {customSnapshot
              ? `${CUSTOM_FAMILY_PLAN_LABEL}: ${customSnapshot.planName}`
              : selectedPlan ? formatPlanOptionLabel(selectedPlan) : "—"}
          </p>
          ) : null}
          {customSnapshot ? (
          <>
          <p>
            <span className="text-muted-foreground">Valor combinado:</span>{" "}
            {formatCurrency(customSnapshot.contractedTotal)}
            {customSnapshot.recurring ? " por mês" : " (não multiplica por integrante)"}
          </p>
          <p>
            <span className="text-muted-foreground">Forma de pagamento:</span>{" "}
            {PAYMENT_METHOD_LABELS[customSnapshot.paymentMethod] ?? customSnapshot.paymentMethod}
            {customSnapshot.paymentMethod === "cartao_credito" ? ` · ${customSnapshot.installments}x` : ""}
          </p>
          </>
          ) : adminCreated ? (
          <>
          <p className="text-xs text-muted-foreground">
            Valor do pacote: {formatCurrency(totalAmount)} (não multiplica por integrante).
          </p>
          <p>
            <span className="text-muted-foreground">Forma de pagamento:</span>{" "}
            {paymentMethod
              ? PREPAID_PAYMENT_METHOD_LABELS[paymentMethod as PrepaidPaymentMethod]
              : "—"}
          </p>
          <p>
            <span className="text-muted-foreground">Parcelas:</span>{" "}
            {paymentMethod === "cartao_credito" ? installments : "1"}
          </p>
          </>
          ) : null}
          <div>
            <p className="text-muted-foreground mb-1">
              Praticantes ({practitionerCount}) — cada um será um aluno individual
            </p>
            <ul className="list-disc pl-5 space-y-1">
              {responsibleTrains ? (
                <li>
                  {fullName} (responsável) — faixa {belt.toLowerCase()}
                </li>
              ) : (
                <li className="list-none -ml-5 text-muted-foreground">
                  Responsável não treina (não conta como aluno ativo)
                </li>
              )}
              {members.map((m) => (
                <li key={m.key}>
                  {m.fullName || "Aluno vinculado"} — faixa {(m.belt || "Branca").toLowerCase()}
                  {m.relationship ? ` · ${m.relationship}` : ""}
                </li>
              ))}
            </ul>
          </div>
          {adminCreated && !customSnapshot ? (
          <p>
            <span className="text-muted-foreground">Valor total do contrato:</span>{" "}
            {formatCurrency(totalAmount)}
          </p>
          ) : null}
          {adminCreated ? (
          <p className="text-xs text-muted-foreground">
            O valor não é multiplicado pela quantidade de integrantes.
          </p>
          ) : null}
        </div>
      ) : null}

      {academyPending && academyLoadFailed && !loadingAcademies ? (
        <div role="alert" className="flex flex-col gap-2 rounded-lg border border-destructive/40 p-3 text-sm">
          <span>Não foi possível identificar a academia. Verifique sua conexão e tente novamente.</span>
          <Button type="button" variant="outline" onClick={() => setAcademyReload((n) => n + 1)}>
            Tentar novamente
          </Button>
        </div>
      ) : null}      <div className="flex gap-2 pt-2">
        <Button
          type="button"
          variant="outline"
          className="flex-1"
          onClick={() => {
            if (step === 0) onBackToTypeChoice();
            else setStep((current) => previousFamilyWizardStep(current, adminCreated));
          }}
        >
          Voltar
        </Button>
        {visibleIndex < visibleSteps.length - 1 ? (
          <Button type="button" className="flex-1" onClick={goNext} disabled={academyPending}>
            {academyPending && loadingAcademies ? "Carregando..." : "Continuar"}
          </Button>
        ) : (
          <Button
            type="button"
            className="flex-1 gradient-primary text-primary-foreground"
            disabled={submitting || (!adminCreated && (!academyId || collection.isPending || collection.isError))}
            onClick={() => void submit()}
          >
            {submitting ? "Enviando..." : "Finalizar cadastro"}
          </Button>
        )}
      </div>
    </div>
  );
}
