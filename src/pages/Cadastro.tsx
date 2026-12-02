import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { UserPlus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { callEdgeFunction } from "@/lib/api";
import { getHomePath } from "@/lib/access";
import { isValidBrazilianWhatsapp, normalizeWhatsapp } from "@/lib/whatsapp-auth";
import { isValidTaxId, normalizeTaxId } from "@/lib/tax-id";
import { isPublicFamilySignupEnabled } from "@/lib/family-catalog-flags";
import { isMinor, validateStudentBirthFields } from "@/lib/student-age";
import type { RegistrationAudience } from "@/lib/registration-flows";
import { FamilyRegistrationWizard } from "@/components/family/FamilyRegistrationWizard";
import {
  ImageConsentFields,
  emptyImageConsentForm,
  type ImageConsentFormValue,
} from "@/components/ImageConsentFields";
import { IMAGE_CONSENT_VERSION, validateConsentSubmission } from "@/lib/image-consent";

const BELTS = [
  "Branca",
  "Cinza",
  "Amarela",
  "Laranja",
  "Verde",
  "Azul",
  "Roxa",
  "Marrom",
  "Preta",
];

const signupSchema = z
  .object({
    fullName: z.string().trim().min(3, "Informe seu nome completo").max(120),
    whatsapp: z
      .string()
      .trim()
      .regex(/^\d+$/, "Apenas números são permitidos")
      .refine((value) => isValidBrazilianWhatsapp(value), {
        message: "Informe um WhatsApp com 11 dígitos (DDD + número)",
      }),
    birthDate: z.string().min(1, "Informe a data de nascimento."),
    guardianName: z.string().trim().max(120).optional().or(z.literal("")),
    academyId: z.string().uuid("Selecione uma academia"),
    billingTaxId: z.string().trim().optional().or(z.literal("")),
    belt: z.string().optional(),
    password: z.string().min(8, "A senha precisa ter pelo menos 8 caracteres").max(100),
    confirmPassword: z.string().min(8).max(100),
    contractType: z.enum(["individual", "familiar"]),
    registrationAudience: z.enum(["new_student", "veterano"]).optional(),
    familyMode: z.enum(["create", "join"]).optional(),
    familyName: z.string().trim().max(120).optional().or(z.literal("")),
    familyInviteCode: z.string().trim().max(20).optional().or(z.literal("")),
    familyRelationship: z.string().trim().max(40).optional().or(z.literal("")),
    estimatedMemberCount: z.string().optional().or(z.literal("")),
    financialResponsibleName: z.string().trim().max(120).optional().or(z.literal("")),
  })
  .superRefine((data, ctx) => {
    const birthError = validateStudentBirthFields({
      birthDate: data.birthDate,
      guardianName: data.guardianName,
    });
    if (birthError) {
      if (birthError.includes("responsável")) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: birthError, path: ["guardianName"] });
      } else {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: birthError, path: ["birthDate"] });
      }
    }
    if (data.contractType === "individual" && !data.registrationAudience) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Selecione se você é novo aluno ou veterano",
        path: ["registrationAudience"],
      });
    }
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ["confirmPassword"],
    message: "As senhas não conferem",
  });

type SignupValues = z.infer<typeof signupSchema>;
type AcademyOption = {
  id: string;
  name: string;
  slug: string;
  prepaid_contracts_enabled?: boolean;
  family_plans_enabled?: boolean;
};

const Cadastro = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { isAuthenticated, loading, roles } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [academies, setAcademies] = useState<AcademyOption[]>([]);
  const [loadingAcademies, setLoadingAcademies] = useState(true);
  const [consent, setConsent] = useState<ImageConsentFormValue>(emptyImageConsentForm);
  const [consentError, setConsentError] = useState<string | null>(null);

  const form = useForm<SignupValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: {
      fullName: "",
      whatsapp: "",
      birthDate: "",
      guardianName: "",
      academyId: "",
      billingTaxId: "",
      belt: "Branca",
      password: "",
      confirmPassword: "",
      contractType: "individual",
      registrationAudience: undefined,
      familyMode: "create",
      familyName: "",
      familyInviteCode: "",
      familyRelationship: "responsável",
      estimatedMemberCount: "3",
      financialResponsibleName: "",
    },
  });

  const selectedAcademyId = form.watch("academyId");
  const birthDateWatch = form.watch("birthDate");
  const contractType = form.watch("contractType");
  const registrationAudience = form.watch("registrationAudience") as RegistrationAudience | undefined;
  const showGuardianRequired = !!birthDateWatch && isMinor(birthDateWatch);

  /** Public family signup needs both commercial flags (family + prepaid catalog). */
  const familyPlansAvailable = academies.some((a) => isPublicFamilySignupEnabled(a));
  const requireTaxId = true;

  useEffect(() => {
    const loadAcademies = async () => {
      const { data, error } = await supabase.rpc("get_public_academies");
      if (error) {
        toast({ title: "Não foi possível carregar as academias", description: error.message, variant: "destructive" });
      } else {
        setAcademies((data ?? []) as AcademyOption[]);
      }
      setLoadingAcademies(false);
    };
    void loadAcademies();
  }, [toast]);


  useEffect(() => {
    if (!loadingAcademies && !familyPlansAvailable && contractType === "familiar") {
      form.setValue("contractType", "individual");
    }
  }, [loadingAcademies, familyPlansAvailable, contractType, form]);

  useEffect(() => {
    if (loadingAcademies || academies.length !== 1) return;
    const only = academies[0];
    if (!selectedAcademyId && only?.id) {
      form.setValue("academyId", only.id);
    }
  }, [loadingAcademies, academies, selectedAcademyId, form]);


  if (!loading && isAuthenticated) {
    return <Navigate to={getHomePath(roles)} replace />;
  }

  const handleWhatsappChange = (e: React.ChangeEvent<HTMLInputElement>, onChange: (v: string) => void) => {
    const digitsOnly = e.target.value.replace(/\D/g, "").slice(0, 11);
    onChange(digitsOnly);
  };

  const onSubmit = async (values: SignupValues) => {
    if (requireTaxId && !isValidTaxId(values.billingTaxId || "")) {
      form.setError("billingTaxId", { message: "CPF (11 dígitos) ou CNPJ (14 dígitos) inválido" });
      return;
    }
    const audience = values.registrationAudience;
    if (!audience) {
      form.setError("registrationAudience", { message: "Selecione o tipo de aluno" });
      return;
    }
    const consentIssue = validateConsentSubmission({
      birthDate: values.birthDate,
      readConfirmed: consent.readConfirmed,
      decision: consent.decision,
      termVersion: IMAGE_CONSENT_VERSION,
      actorRole: isMinor(values.birthDate) ? "responsavel" : "aluno",
      actorName: isMinor(values.birthDate) ? consent.actorName || values.guardianName : values.fullName,
      relationship: consent.relationship,
      legalAuthorityConfirmed: consent.legalAuthorityConfirmed,
    });
    if (consentIssue) {
      setConsentError(consentIssue);
      return;
    }
    setConsentError(null);

    setSubmitting(true);
    const whatsapp = normalizeWhatsapp(values.whatsapp);

    try {
      await callEdgeFunction<{ success: boolean; message?: string }>(
        "register-student",
        {
          full_name: values.fullName.trim(),
          whatsapp,
          password: values.password,
          academy_id: values.academyId,
          belt: values.belt || "Branca",
          billing_tax_id: values.billingTaxId ? normalizeTaxId(values.billingTaxId) : null,
          plan_id: null,
          birth_date: values.birthDate,
          guardian_name: values.guardianName?.trim() || null,
          payment_method: null,
          installments: null,
          registration_audience: audience,
          requested_training_days: null,
          contract_type: "individual",
          image_consent: {
            read_confirmed: true,
            decision: consent.decision,
            term_version: IMAGE_CONSENT_VERSION,
            actor_name: isMinor(values.birthDate) ? consent.actorName.trim() : values.fullName.trim(),
            actor_role: isMinor(values.birthDate) ? "responsavel" : "aluno",
            relationship: consent.relationship.trim() || null,
            document: consent.document || null,
            contact: consent.contact.trim() || values.whatsapp,
            legal_authority_confirmed: isMinor(values.birthDate) ? consent.legalAuthorityConfirmed : false,
          },
        },
        { requireAuth: false },
      );

      toast({
        title: "Cadastro realizado",
        description:
          "Seu cadastro foi realizado com sucesso! A administração da Faith Brothers entrará em contato para definir seu plano e as condições de pagamento.",
      });
      navigate("/login", { replace: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Tente novamente.";
      toast({
        title: "Não foi possível criar a conta",
        description: message,
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const submitDisabled = submitting || loadingAcademies || !registrationAudience;

  return (
    <div className="min-h-dvh bg-background flex items-center justify-center px-4 py-6 sm:py-10">
      <div className="mx-auto w-full max-w-lg rounded-3xl border border-border bg-card shadow-card overflow-hidden">
        <section className="gradient-primary p-4 text-primary-foreground text-center sm:p-8">
          <p className="text-xs uppercase tracking-[0.35em] text-primary-foreground/80">Faith Brothers</p>
          <h1 className="mt-3 font-display text-3xl font-bold tracking-wide">Cadastro de Aluno</h1>
          <p className="mt-2 text-sm text-primary-foreground/85">
            Crie sua conta para acompanhar treinos, graduação e pagamentos
          </p>
        </section>

        <section className="p-4 sm:p-8">
          {!loadingAcademies && familyPlansAvailable ? (
            <div className="mb-6 space-y-3">
              <div className="space-y-1">
                <p className="text-sm font-medium">Tipo de cadastro</p>
                <p className="text-xs text-muted-foreground">
                  Escolha se o cadastro é individual ou de um plano familiar.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Button
                  type="button"
                  className="h-auto min-h-11 whitespace-normal px-3 py-3 text-sm"
                  variant={contractType === "individual" ? "default" : "outline"}
                  onClick={() => form.setValue("contractType", "individual")}
                >
                  Plano Individual
                </Button>
                <Button
                  type="button"
                  className="h-auto min-h-11 whitespace-normal px-3 py-3 text-sm"
                  variant={contractType === "familiar" ? "default" : "outline"}
                  onClick={() => form.setValue("contractType", "familiar")}
                >
                  Plano Familiar
                </Button>
              </div>
            </div>
          ) : null}

          {!loadingAcademies && familyPlansAvailable && contractType === "familiar" ? (
            <FamilyRegistrationWizard
              onBackToTypeChoice={() => form.setValue("contractType", "individual")}
            />
          ) : (
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <FormField
                control={form.control}
                name="registrationAudience"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Você já treina na Faith Brothers?</FormLabel>
                    <div className="grid grid-cols-1 gap-2">
                      <Button
                        type="button"
                        className="h-auto min-h-11 whitespace-normal px-3 py-3 text-sm"
                        variant={field.value === "new_student" ? "default" : "outline"}
                        onClick={() => field.onChange("new_student")}
                      >
                        Ainda não sou aluno / Quero iniciar
                      </Button>
                      <Button
                        type="button"
                        className="h-auto min-h-11 whitespace-normal px-3 py-3 text-sm"
                        variant={field.value === "veterano" ? "default" : "outline"}
                        onClick={() => field.onChange("veterano")}
                      >
                        Já sou aluno / Veterano
                      </Button>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="fullName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Nome completo</FormLabel>
                    <FormControl>
                      <Input placeholder="Seu nome" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="whatsapp"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>WhatsApp</FormLabel>
                    <FormControl>
                      <Input
                        inputMode="numeric"
                        maxLength={11}
                        placeholder="31999999999"
                        value={field.value}
                        onChange={(e) => handleWhatsappChange(e, field.onChange)}
                        onBlur={field.onBlur}
                        name={field.name}
                        ref={field.ref}
                      />
                    </FormControl>
                    <p className="text-xs text-muted-foreground">11 dígitos com DDD, sem espaços</p>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="birthDate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Data de nascimento</FormLabel>
                    <FormControl>
                      <Input type="date" max={new Date().toISOString().slice(0, 10)} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="guardianName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      Nome do responsável
                      {showGuardianRequired ? " *" : " (se menor de idade)"}
                    </FormLabel>
                    <FormControl>
                      <Input
                        placeholder={
                          showGuardianRequired
                            ? "Obrigatório para menores de 18 anos"
                            : "Opcional para maiores de idade"
                        }
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="billingTaxId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      CPF ou CNPJ de cobrança
                      {requireTaxId ? "" : " (opcional se entrar em família)"}
                    </FormLabel>
                    <FormControl>
                      <Input
                        inputMode="numeric"
                        placeholder="Somente números"
                        value={field.value}
                        onChange={(e) => field.onChange(e.target.value.replace(/\D/g, "").slice(0, 14))}
                        onBlur={field.onBlur}
                        name={field.name}
                        ref={field.ref}
                      />
                    </FormControl>
                    <p className="text-xs text-muted-foreground">
                      CPF/CNPJ de cobrança individual. Não é exibido publicamente.
                    </p>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="academyId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Academia</FormLabel>
                    <Select
                      onValueChange={field.onChange}
                      value={field.value || undefined}
                      disabled={loadingAcademies}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={loadingAcademies ? "Carregando..." : "Selecione a academia"} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {academies.map((academy) => (
                          <SelectItem key={academy.id} value={academy.id}>
                            {academy.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <p className="rounded-xl border border-border bg-secondary/40 p-3 text-sm text-muted-foreground">
                Plano, frequência, vigência e pagamento não são escolhidos neste cadastro. A administração define as condições depois da análise.
              </p>

              <ImageConsentFields
                birthDate={birthDateWatch}
                value={consent}
                onChange={setConsent}
                error={consentError}
              />


              <FormField
                control={form.control}
                name="belt"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Faixa atual</FormLabel>
                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Selecione a faixa" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {BELTS.map((belt) => (
                          <SelectItem key={belt} value={belt}>
                            {belt}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid gap-4 md:grid-cols-2">
                <FormField
                  control={form.control}
                  name="password"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Senha</FormLabel>
                      <FormControl>
                        <PasswordInput autoComplete="new-password" placeholder="••••••••" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="confirmPassword"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Confirmar senha</FormLabel>
                      <FormControl>
                        <PasswordInput autoComplete="new-password" placeholder="••••••••" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <Button type="submit" className="w-full" disabled={submitDisabled}>
                <UserPlus className="h-4 w-4" />
                {submitting ? "Criando conta..." : "Finalizar cadastro"}
              </Button>
            </form>
          </Form>
          )}

          <p className="mt-6 text-sm text-muted-foreground text-center">
            Já tem conta?{" "}
            <Link to="/login" className="font-medium text-primary hover:underline">
              Fazer login
            </Link>
          </p>
        </section>
      </div>
    </div>
  );
};

export default Cadastro;
