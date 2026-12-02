-- Admin commercial approval and public registration without client-chosen prices.
CREATE OR REPLACE FUNCTION public.approve_student(
  _student_id UUID,
  _approve BOOLEAN DEFAULT TRUE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _academy_id UUID;
  _current_status public.student_status;
  _review TEXT;
  _audience TEXT;
  _already_approved_at TIMESTAMPTZ;
  _family_id UUID;
  _plan_id_current UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Não autenticado' USING ERRCODE = 'P0001';
  END IF;

  SELECT
    s.academy_id,
    s.status,
    s.payment_review_status,
    s.registration_audience,
    s.approved_at,
    s.pending_family_group_id,
    s.plan_id
  INTO
    _academy_id,
    _current_status,
    _review,
    _audience,
    _already_approved_at,
    _family_id,
    _plan_id_current
  FROM public.students s
  WHERE s.id = _student_id;

  IF _academy_id IS NULL THEN
    RAISE EXCEPTION 'Aluno não encontrado' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    JOIN public.user_roles ur ON ur.user_id = p.user_id
    WHERE p.user_id = auth.uid()
      AND p.academy_id = _academy_id
      AND ur.role IN ('admin', 'professor')
  ) THEN
    RAISE EXCEPTION 'Acesso negado: somente admin ou professor da academia pode aprovar alunos'
      USING ERRCODE = 'P0001';
  END IF;

  IF _approve IS TRUE AND _already_approved_at IS NOT NULL THEN
    RETURN;
  END IF;

  IF _current_status IS DISTINCT FROM 'pendente_aprovacao'::public.student_status THEN
    RAISE EXCEPTION 'Aluno não está pendente de aprovação (status atual: %)', _current_status
      USING ERRCODE = 'P0001';
  END IF;

  IF _approve IS TRUE AND NOT EXISTS (
    SELECT 1
    FROM public.enrollment_commercial_terms t
    WHERE t.status = 'applied'
      AND (
        t.student_id = _student_id
        OR (
          t.family_group_id IS NOT NULL
          AND t.family_group_id = (
            SELECT s2.pending_family_group_id FROM public.students s2 WHERE s2.id = _student_id
          )
        )
      )
  ) THEN
    RAISE EXCEPTION 'Defina e confirme as condições comerciais antes de aprovar o cadastro.'
      USING ERRCODE = 'P0001';
  END IF;

  IF _approve IS TRUE AND NOT public.is_admin_only(_academy_id) THEN
    IF COALESCE(_review, 'nao_aplicavel') <> 'nao_aplicavel' THEN
      RAISE EXCEPTION 'Somente administrador pode processar cadastro com pagamento antecipado'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF _approve IS NOT TRUE THEN
    UPDATE public.students
    SET
      status = 'rejeitado'::public.student_status,
      payment_review_status = CASE
        WHEN COALESCE(payment_review_status, 'nao_aplicavel') = 'aguardando_conferencia' THEN 'recusado'
        ELSE payment_review_status
      END,
      updated_at = now()
    WHERE id = _student_id
      AND status = 'pendente_aprovacao'::public.student_status;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Não foi possível processar o cadastro do aluno' USING ERRCODE = 'P0001';
    END IF;
    RETURN;
  END IF;

  -- Veteran: cadastral only → wait for commercial modality (no financial activation)
  IF COALESCE(_audience, '') = 'veterano' AND _plan_id_current IS NULL THEN
    UPDATE public.students
    SET
      billing_period_status = 'aguardando_escolha',
      approved_at = now(),
      approved_by = auth.uid(),
      updated_at = now()
    WHERE id = _student_id
      AND status = 'pendente_aprovacao'::public.student_status;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Não foi possível processar o cadastro do aluno' USING ERRCODE = 'P0001';
    END IF;
    RETURN;
  END IF;

  -- Prepaid / machine: cadastral only — stay pending + unpaid until “Pagamento aprovado”
  IF COALESCE(_review, 'nao_aplicavel') = 'aguardando_conferencia' THEN
    UPDATE public.students
    SET
      approved_at = now(),
      approved_by = auth.uid(),
      updated_at = now()
    WHERE id = _student_id
      AND status = 'pendente_aprovacao'::public.student_status;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Não foi possível processar o cadastro do aluno' USING ERRCODE = 'P0001';
    END IF;

    -- Family unit: mark all pending members of the same pending family group
    IF _family_id IS NOT NULL THEN
      UPDATE public.students
      SET
        approved_at = COALESCE(approved_at, now()),
        approved_by = COALESCE(approved_by, auth.uid()),
        updated_at = now()
      WHERE pending_family_group_id = _family_id
        AND status = 'pendente_aprovacao'::public.student_status
        AND approved_at IS NULL;
    END IF;

    RETURN;
  END IF;

  -- Monthly / Asaas (or other non-machine pending): cadastral approve activates + billing cron continues
  UPDATE public.students
  SET
    status = 'ativo'::public.student_status,
    approved_at = now(),
    approved_by = auth.uid(),
    updated_at = now()
  WHERE id = _student_id
    AND status = 'pendente_aprovacao'::public.student_status;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Não foi possível processar o cadastro do aluno' USING ERRCODE = 'P0001';
  END IF;
END;
$$;


REVOKE ALL ON FUNCTION public.approve_student(UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_student(UUID, BOOLEAN) TO authenticated, service_role;


CREATE OR REPLACE FUNCTION public.approve_enrollment_with_terms(
  _student_id UUID,
  _mode TEXT,
  _plan_id UUID,
  _payment_method TEXT,
  _installments INTEGER,
  _contracted_total NUMERIC,
  _starts_on DATE,
  _due_day INTEGER,
  _notes TEXT,
  _plan_name TEXT DEFAULT NULL,
  _weekly_frequency INTEGER DEFAULT NULL,
  _duration_months INTEGER DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _student public.students%ROWTYPE;
  _plan public.plans%ROWTYPE;
  _duration INTEGER;
  _catalog_total NUMERIC(12,2);
  _catalog_monthly NUMERIC(12,2);
  _contracted NUMERIC(12,2);
  _monthly NUMERIC(12,2);
  _review TEXT;
  _installments_final INTEGER;
BEGIN
  SELECT * INTO _student FROM public.students WHERE id = _student_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aluno não encontrado' USING ERRCODE = 'P0001';
  END IF;
  IF NOT public.is_admin_only(_student.academy_id) THEN
    RAISE EXCEPTION 'Somente administrador pode definir condições comerciais.' USING ERRCODE = '42501';
  END IF;
  IF _student.approved_at IS NOT NULL THEN
    RETURN;
  END IF;
  IF _student.status IS DISTINCT FROM 'pendente_aprovacao'::public.student_status THEN
    RAISE EXCEPTION 'Aluno não está pendente de aprovação' USING ERRCODE = 'P0001';
  END IF;

  IF _student.pending_family_group_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.enrollment_commercial_terms t
    WHERE t.family_group_id = _student.pending_family_group_id
      AND t.status = 'applied'
  ) THEN
    PERFORM public.approve_student(_student.id, TRUE);
    RETURN;
  END IF;

  IF _mode = 'custom' AND _plan_id IS NULL THEN
    IF _payment_method NOT IN ('pix', 'boleto', 'cartao_credito', 'cartao_debito', 'dinheiro') THEN
      RAISE EXCEPTION 'Forma de pagamento não suportada.' USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(btrim(COALESCE(_plan_name, '')), '') IS NULL OR length(btrim(_plan_name)) < 3 THEN
      RAISE EXCEPTION 'Informe o nome ou a descrição do plano personalizado.' USING ERRCODE = 'P0001';
    END IF;
    IF _weekly_frequency IS NULL OR _weekly_frequency NOT IN (1, 2, 3, 5) THEN
      RAISE EXCEPTION 'Frequência semanal inválida.' USING ERRCODE = 'P0001';
    END IF;
    IF _duration_months IS NULL OR _duration_months NOT IN (1, 3, 6, 12) THEN
      RAISE EXCEPTION 'Vigência inválida.' USING ERRCODE = 'P0001';
    END IF;
    IF _contracted_total IS NULL OR _contracted_total <= 0 THEN
      RAISE EXCEPTION 'Informe o valor negociado.' USING ERRCODE = 'P0001';
    END IF;
    _contracted := ROUND(_contracted_total, 2);
    _duration := _duration_months;
    IF _payment_method = 'boleto' THEN
      _installments_final := NULL;
      _review := 'nao_aplicavel';
      _monthly := _contracted;
    ELSE
      _review := 'aguardando_conferencia';
      _installments_final := CASE
        WHEN _payment_method = 'cartao_credito' THEN COALESCE(_installments, 1)
        ELSE 1
      END;
      IF _installments_final < 1 OR _installments_final > 12 THEN
        RAISE EXCEPTION 'Quantidade de parcelas inválida.' USING ERRCODE = 'P0001';
      END IF;
      _monthly := ROUND(_contracted / _duration, 2);
    END IF;
    INSERT INTO public.enrollment_commercial_terms (
      academy_id, student_id, family_group_id, mode, plan_id, plan_name_snapshot,
      audience_snapshot, category_snapshot, weekly_frequency, duration_months, billing_mode_snapshot,
      catalog_total_snapshot, catalog_monthly_snapshot, contracted_total, contracted_monthly,
      payment_method, installments, starts_on, due_day, notes, defined_by, status
    ) VALUES (
      _student.academy_id, _student.id, _student.pending_family_group_id, 'custom', NULL,
      left(btrim(_plan_name), 120), NULL, 'personalizado', _weekly_frequency, _duration,
      CASE WHEN _payment_method = 'boleto' THEN 'asaas_monthly' ELSE 'machine_prepaid' END,
      0, 0, _contracted, _monthly, _payment_method, _installments_final, _starts_on, _due_day,
      NULLIF(left(btrim(COALESCE(_notes, '')), 500), ''), auth.uid(), 'applied'
    );
    UPDATE public.students
    SET
      plan_id = NULL,
      requested_payment_method = _payment_method,
      requested_installments = _installments_final,
      requested_training_days = _weekly_frequency,
      payment_review_status = _review,
      contracted_total_amount = _contracted,
      contracted_monthly_amount = _monthly,
      commercial_defined_by = auth.uid(),
      commercial_defined_at = now(),
      updated_at = now()
    WHERE id = _student.id;
    IF _student.pending_family_group_id IS NOT NULL THEN
      UPDATE public.students
      SET
        plan_id = NULL,
        requested_payment_method = _payment_method,
        requested_installments = _installments_final,
        requested_training_days = _weekly_frequency,
        payment_review_status = _review,
        contracted_total_amount = _contracted,
        contracted_monthly_amount = NULL,
        commercial_defined_by = auth.uid(),
        commercial_defined_at = now(),
        updated_at = now()
      WHERE pending_family_group_id = _student.pending_family_group_id
        AND status = 'pendente_aprovacao'::public.student_status
        AND id <> _student.id;
    END IF;
    PERFORM public.approve_student(_student.id, TRUE);
    RETURN;
  END IF;

  SELECT * INTO _plan FROM public.plans
  WHERE id = _plan_id AND academy_id = _student.academy_id AND active IS TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plano inválido ou inativo.' USING ERRCODE = 'P0001';
  END IF;
  IF _student.pending_family_group_id IS NOT NULL AND COALESCE(_plan.audience, '') <> 'familia' THEN
    RAISE EXCEPTION 'Selecione um plano familiar oficial.' USING ERRCODE = 'P0001';
  END IF;
  IF _student.pending_family_group_id IS NULL AND COALESCE(_plan.audience, '') = 'familia' THEN
    RAISE EXCEPTION 'Plano familiar não se aplica a este cadastro individual.' USING ERRCODE = 'P0001';
  END IF;
  IF _payment_method NOT IN ('pix', 'boleto', 'cartao_credito', 'cartao_debito', 'dinheiro') THEN
    RAISE EXCEPTION 'Forma de pagamento não suportada.' USING ERRCODE = 'P0001';
  END IF;
  IF COALESCE(_plan.billing_mode, '') IN ('machine_prepaid', 'machine_dropin') AND _payment_method = 'boleto' THEN
    RAISE EXCEPTION 'Esta forma de pagamento não é compatível com o plano.' USING ERRCODE = 'P0001';
  END IF;
  IF _due_day IS NOT NULL AND (_due_day < 1 OR _due_day > 28) THEN
    RAISE EXCEPTION 'O dia de vencimento deve estar entre 1 e 28.' USING ERRCODE = 'P0001';
  END IF;

  _duration := CASE WHEN COALESCE(_plan.duration_months, 0) > 0 THEN _plan.duration_months ELSE 1 END;
  _catalog_total := CASE
    WHEN COALESCE(_plan.package_total_amount, 0) > 0 THEN ROUND(_plan.package_total_amount, 2)
    ELSE ROUND(COALESCE(NULLIF(_plan.reference_monthly_price, 0), _plan.monthly_price) * _duration, 2)
  END;
  _catalog_monthly := ROUND(COALESCE(NULLIF(_plan.reference_monthly_price, 0), _plan.monthly_price), 2);
  IF _mode = 'official' THEN
    _contracted := _catalog_total;
  ELSIF _mode = 'custom' THEN
    IF _contracted_total IS NULL OR _contracted_total <= 0 THEN
      RAISE EXCEPTION 'Informe o valor negociado.' USING ERRCODE = 'P0001';
    END IF;
    _contracted := ROUND(_contracted_total, 2);
  ELSE
    RAISE EXCEPTION 'Modalidade comercial inválida.' USING ERRCODE = 'P0001';
  END IF;

  IF _payment_method = 'boleto' THEN
    _installments_final := NULL;
    _review := 'nao_aplicavel';
    _monthly := CASE WHEN _mode = 'custom' THEN _contracted ELSE _catalog_monthly END;
    _contracted := _monthly;
  ELSE
    _review := 'aguardando_conferencia';
    _installments_final := COALESCE(_installments, 1);
    IF _payment_method <> 'cartao_credito' THEN
      _installments_final := 1;
    ELSIF _installments_final < 1 OR _installments_final > GREATEST(COALESCE(_plan.max_installments, 1), 12) THEN
      RAISE EXCEPTION 'Quantidade de parcelas inválida.' USING ERRCODE = 'P0001';
    END IF;
    _monthly := ROUND(_contracted / _duration, 2);
  END IF;

  INSERT INTO public.enrollment_commercial_terms (
    academy_id, student_id, family_group_id, mode, plan_id, plan_name_snapshot,
    audience_snapshot, category_snapshot, weekly_frequency, duration_months, billing_mode_snapshot,
    catalog_total_snapshot, catalog_monthly_snapshot, contracted_total, contracted_monthly,
    payment_method, installments, starts_on, due_day, notes, defined_by, status
  ) VALUES (
    _student.academy_id, _student.id, _student.pending_family_group_id, _mode, _plan.id, _plan.name,
    _plan.audience, COALESCE(_plan.category, _plan.plan_kind), _plan.training_days_per_week,
    _duration, _plan.billing_mode, _catalog_total, _catalog_monthly, _contracted, _monthly,
    _payment_method, _installments_final, _starts_on, _due_day, NULLIF(left(btrim(COALESCE(_notes, '')), 500), ''),
    auth.uid(), 'applied'
  );

  UPDATE public.students
  SET
    plan_id = _plan.id,
    requested_payment_method = _payment_method,
    requested_installments = _installments_final,
    requested_training_days = COALESCE(_plan.training_days_per_week, requested_training_days),
    payment_review_status = _review,
    contracted_total_amount = _contracted,
    contracted_monthly_amount = _monthly,
    commercial_defined_by = auth.uid(),
    commercial_defined_at = now(),
    updated_at = now()
  WHERE id = _student.id;

  IF _student.pending_family_group_id IS NOT NULL THEN
    UPDATE public.students
    SET
      plan_id = _plan.id,
      requested_payment_method = _payment_method,
      requested_installments = _installments_final,
      payment_review_status = _review,
      contracted_total_amount = _contracted,
      contracted_monthly_amount = _monthly,
      commercial_defined_by = auth.uid(),
      commercial_defined_at = now(),
      updated_at = now()
    WHERE pending_family_group_id = _student.pending_family_group_id
      AND status = 'pendente_aprovacao'::public.student_status
      AND id <> _student.id;
  END IF;

  PERFORM public.approve_student(_student.id, TRUE);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_enrollment_with_terms(UUID, TEXT, UUID, TEXT, INTEGER, NUMERIC, DATE, INTEGER, TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_enrollment_with_terms(UUID, TEXT, UUID, TEXT, INTEGER, NUMERIC, DATE, INTEGER, TEXT, TEXT, INTEGER, INTEGER) TO authenticated;


CREATE OR REPLACE FUNCTION public.complete_student_registration_atomic(_user_id uuid, _academy_id uuid, _full_name text, _whatsapp text, _belt text DEFAULT 'Branca'::text, _tax_id text DEFAULT NULL::text, _plan_id uuid DEFAULT NULL::uuid, _birth_date date DEFAULT NULL::date, _guardian_name text DEFAULT NULL::text, _payment_method text DEFAULT NULL::text, _installments integer DEFAULT NULL::integer, _contract_type text DEFAULT 'individual'::text, _family_mode text DEFAULT NULL::text, _family_name text DEFAULT NULL::text, _family_invite_code text DEFAULT NULL::text, _family_relationship text DEFAULT 'integrante'::text, _estimated_member_count integer DEFAULT NULL::integer, _financial_responsible_name text DEFAULT NULL::text, _financial_responsible_phone text DEFAULT NULL::text, _financial_responsible_email text DEFAULT NULL::text, _registration_audience text DEFAULT NULL::text, _requested_training_days integer DEFAULT NULL::integer,
  _require_image_consent boolean DEFAULT false,
  _image_decision text DEFAULT NULL,
  _image_actor_name text DEFAULT NULL,
  _image_actor_role text DEFAULT NULL,
  _image_relationship text DEFAULT NULL,
  _image_document text DEFAULT NULL,
  _image_contact text DEFAULT NULL,
  _image_legal_authority boolean DEFAULT false,
  _image_term_version text DEFAULT NULL,
  _image_origin text DEFAULT NULL,
  _image_read_confirmed boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $function$
DECLARE
  _clean_wa TEXT;
  _clean_tax TEXT;
  _full_name_trimmed TEXT;
  _belt_val TEXT;
  _guardian_trimmed TEXT;
  _student_id UUID;
  _age_years INTEGER;
  _plan public.plans%ROWTYPE;
  _prepaid_on BOOLEAN := FALSE;
  _family_on BOOLEAN := FALSE;
  _review_status TEXT := 'nao_aplicavel';
  _method TEXT;
  _installments_final INTEGER;
  _contract_type_final TEXT := COALESCE(NULLIF(btrim(_contract_type), ''), 'individual');
  _family_mode_final TEXT := NULLIF(btrim(COALESCE(_family_mode, '')), '');
  _family_id UUID;
  _invite TEXT;
  _resp_name TEXT;
  _audience TEXT := NULLIF(btrim(COALESCE(_registration_audience, '')), '');
  _days INTEGER := _requested_training_days;
  _period_status TEXT := 'nao_aplicavel';
BEGIN
  IF _user_id IS NULL THEN
    RAISE EXCEPTION 'user_id obrigatório' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = _user_id) THEN
    RAISE EXCEPTION 'Usuário de autenticação não encontrado' USING ERRCODE = 'P0001';
  END IF;

  _full_name_trimmed := left(btrim(_full_name), 120);
  IF _full_name_trimmed IS NULL OR _full_name_trimmed = '' THEN
    RAISE EXCEPTION 'Nome é obrigatório' USING ERRCODE = 'P0001';
  END IF;

  _clean_wa := regexp_replace(btrim(COALESCE(_whatsapp, '')), '[^0-9]', '', 'g');
  IF length(_clean_wa) >= 12 AND _clean_wa LIKE '55%' THEN
    _clean_wa := substring(_clean_wa FROM 3);
  END IF;
  IF _clean_wa !~ '^\d{11}$' THEN
    RAISE EXCEPTION 'WhatsApp inválido. Informe 11 dígitos com DDD.' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.academies WHERE id = _academy_id) THEN
    RAISE EXCEPTION 'Academia inválida' USING ERRCODE = 'P0001';
  END IF;

  SELECT
    COALESCE(s.prepaid_contracts_enabled, FALSE),
    COALESCE(s.family_plans_enabled, FALSE)
  INTO _prepaid_on, _family_on
  FROM public.academy_billing_settings s
  WHERE s.academy_id = _academy_id;

  IF _audience IS NOT NULL AND _audience NOT IN ('new_student', 'veterano') THEN
    RAISE EXCEPTION 'Público de cadastro inválido.' USING ERRCODE = 'P0001';
  END IF;

  IF _audience = 'veterano' THEN
    IF _days IS NOT NULL AND _days NOT IN (1, 2, 3, 5) THEN
      RAISE EXCEPTION 'Veterano: escolha 1, 2, 3 ou 5 dias por semana.' USING ERRCODE = 'P0001';
    END IF;
    _plan_id := NULL;
    _method := NULL;
    _installments_final := NULL;
    _review_status := 'nao_aplicavel';
    _period_status := 'nao_aplicavel';
  ELSE
    IF _plan_id IS NULL THEN
      _method := NULL;
      _installments_final := NULL;
      _review_status := 'nao_aplicavel';
      _period_status := 'nao_aplicavel';
    ELSE
    SELECT * INTO _plan
    FROM public.plans p
    WHERE p.id = _plan_id AND p.academy_id = _academy_id AND p.active = TRUE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Plano inválido ou inativo para esta academia.' USING ERRCODE = 'P0001';
    END IF;

    IF COALESCE(_plan.billing_mode, 'asaas_monthly') <> 'asaas_monthly' AND NOT _prepaid_on THEN
      RAISE EXCEPTION 'Pacotes antecipados não estão habilitados para esta academia.' USING ERRCODE = 'P0001';
    END IF;

    IF _audience = 'new_student'
       AND COALESCE(_plan.audience, 'normal') NOT IN ('new_student', 'normal') THEN
      RAISE EXCEPTION 'Plano não destinado a novo aluno / iniciante.' USING ERRCODE = 'P0001';
    END IF;

    _method := NULLIF(btrim(COALESCE(_payment_method, '')), '');

    IF COALESCE(_plan.billing_mode, 'asaas_monthly') IN ('machine_prepaid', 'machine_dropin') THEN
      IF _method IS NULL OR _method NOT IN ('cartao_credito', 'cartao_debito', 'pix', 'dinheiro') THEN
        RAISE EXCEPTION 'Informe a forma de pagamento do pacote.' USING ERRCODE = 'P0001';
      END IF;
      _installments_final := COALESCE(_installments, 1);
      IF _method <> 'cartao_credito' THEN
        _installments_final := 1;
      ELSIF COALESCE(_plan.allows_installments, FALSE) IS NOT TRUE THEN
        _installments_final := 1;
      ELSIF _installments_final < 1 OR _installments_final > COALESCE(_plan.max_installments, 1) THEN
        RAISE EXCEPTION 'Quantidade de parcelas inválida para este plano.' USING ERRCODE = 'P0001';
      END IF;
      _review_status := 'aguardando_conferencia';
    ELSIF _audience = 'new_student' THEN
      -- Monthly new student: boleto (Asaas) OR physical machine methods
      IF _method IS NULL OR _method NOT IN ('boleto', 'cartao_credito', 'cartao_debito', 'pix', 'dinheiro') THEN
        RAISE EXCEPTION 'Informe a forma de pagamento (boleto ou maquininha).' USING ERRCODE = 'P0001';
      END IF;
      IF _method = 'boleto' THEN
        _installments_final := NULL;
        _review_status := 'nao_aplicavel';
      ELSE
        _installments_final := COALESCE(_installments, 1);
        IF _method <> 'cartao_credito' THEN
          _installments_final := 1;
        ELSIF _installments_final < 1 OR _installments_final > 12 THEN
          RAISE EXCEPTION 'Quantidade de parcelas inválida.' USING ERRCODE = 'P0001';
        END IF;
        -- Card/machine: never paid until ADM confirms
        _review_status := 'aguardando_conferencia';
      END IF;
    ELSE
      _method := NULL;
      _installments_final := NULL;
      _review_status := 'nao_aplicavel';
    END IF;
    END IF;
  END IF;

  IF _contract_type_final NOT IN ('individual', 'familiar') THEN
    RAISE EXCEPTION 'Tipo de contrato inválido.' USING ERRCODE = 'P0001';
  END IF;

  IF _contract_type_final = 'familiar' AND NOT _family_on THEN
    RAISE EXCEPTION 'Plano familiar não está habilitado para esta academia.' USING ERRCODE = 'P0001';
  END IF;

  IF _birth_date IS NULL THEN
    RAISE EXCEPTION 'Informe a data de nascimento.' USING ERRCODE = 'P0001';
  END IF;
  IF _birth_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'A data de nascimento não pode ser futura.' USING ERRCODE = 'P0001';
  END IF;

  _age_years := EXTRACT(YEAR FROM age(CURRENT_DATE, _birth_date))::INTEGER;
  IF _age_years > 100 THEN
    RAISE EXCEPTION 'Confira a data de nascimento informada.' USING ERRCODE = 'P0001';
  END IF;

  _guardian_trimmed := NULLIF(left(btrim(COALESCE(_guardian_name, '')), 120), '');
  IF _age_years < 18 AND _guardian_trimmed IS NULL THEN
    RAISE EXCEPTION 'Informe o nome do responsável para alunos menores de idade.' USING ERRCODE = 'P0001';
  END IF;

  _clean_tax := public.normalize_tax_id(_tax_id);
  IF NOT (
    _contract_type_final = 'familiar'
    AND _family_mode_final = 'join'
  ) THEN
    IF _clean_tax IS NULL OR NOT public.is_valid_tax_id(_clean_tax) THEN
      RAISE EXCEPTION 'CPF ou CNPJ inválido. Informe 11 dígitos (CPF) ou 14 dígitos (CNPJ).'
        USING ERRCODE = 'P0001';
    END IF;
  ELSIF _clean_tax IS NOT NULL AND _clean_tax <> '' AND NOT public.is_valid_tax_id(_clean_tax) THEN
    RAISE EXCEPTION 'CPF ou CNPJ inválido.' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = _user_id AND ur.role IN ('admin', 'professor')
  ) THEN
    RAISE EXCEPTION 'Este usuário já possui papel de equipe' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE regexp_replace(btrim(COALESCE(p.whatsapp, '')), '[^0-9]', '', 'g') = _clean_wa
      AND p.user_id <> _user_id
  ) THEN
    RAISE EXCEPTION 'Este WhatsApp já está cadastrado.' USING ERRCODE = '23505';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.students s
    WHERE regexp_replace(btrim(s.whatsapp), '[^0-9]', '', 'g') = _clean_wa
      AND s.profile_user_id IS DISTINCT FROM _user_id
  ) THEN
    RAISE EXCEPTION 'Este WhatsApp já está cadastrado.' USING ERRCODE = '23505';
  END IF;

  IF _clean_tax IS NOT NULL AND _clean_tax <> '' AND EXISTS (
    SELECT 1 FROM public.student_billing_profiles sbp WHERE sbp.tax_id = _clean_tax
  ) THEN
    RAISE EXCEPTION 'Este CPF/CNPJ já está cadastrado.' USING ERRCODE = '23505';
  END IF;

  _belt_val := COALESCE(NULLIF(btrim(COALESCE(_belt, '')), ''), 'Branca');

  IF _contract_type_final = 'familiar' THEN
    IF _family_mode_final = 'create' THEN
      _resp_name := COALESCE(
        NULLIF(left(btrim(COALESCE(_financial_responsible_name, '')), 120), ''),
        _full_name_trimmed
      );
      _invite := public.generate_family_invite_code();
      INSERT INTO public.family_groups (
        academy_id, name, invite_code,
        financial_responsible_name,
        financial_responsible_tax_id,
        financial_responsible_phone,
        financial_responsible_email,
        estimated_member_count,
        status
      ) VALUES (
        _academy_id,
        COALESCE(NULLIF(left(btrim(COALESCE(_family_name, '')), 120), ''), 'Família ' || _resp_name),
        _invite,
        _resp_name,
        _clean_tax,
        NULLIF(regexp_replace(btrim(COALESCE(_financial_responsible_phone, _clean_wa)), '[^0-9]', '', 'g'), ''),
        NULLIF(left(btrim(COALESCE(_financial_responsible_email, '')), 160), ''),
        CASE WHEN _estimated_member_count IS NULL OR _estimated_member_count < 1 THEN 3 ELSE _estimated_member_count END,
        'pendente'
      )
      RETURNING id INTO _family_id;
    ELSIF _family_mode_final = 'join' THEN
      _invite := upper(btrim(COALESCE(_family_invite_code, '')));
      IF length(_invite) < 4 THEN
        RAISE EXCEPTION 'Informe o código familiar para entrar no grupo.' USING ERRCODE = 'P0001';
      END IF;
      SELECT g.id INTO _family_id
      FROM public.family_groups g
      WHERE g.academy_id = _academy_id
        AND g.invite_code = _invite
        AND g.status IN ('pendente', 'ativo')
      LIMIT 1;
      IF _family_id IS NULL THEN
        RAISE EXCEPTION 'Código familiar inválido ou grupo inativo.' USING ERRCODE = 'P0001';
      END IF;
    ELSE
      RAISE EXCEPTION 'Informe se deseja criar ou entrar em uma família.' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  INSERT INTO public.profiles (user_id, academy_id, full_name, whatsapp)
  VALUES (_user_id, _academy_id, _full_name_trimmed, _clean_wa)
  ON CONFLICT (user_id) DO UPDATE
    SET academy_id = EXCLUDED.academy_id,
        full_name  = EXCLUDED.full_name,
        whatsapp   = EXCLUDED.whatsapp,
        updated_at = now();

  INSERT INTO public.user_roles (user_id, role)
  VALUES (_user_id, 'aluno'::public.app_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  INSERT INTO public.students (
    academy_id,
    profile_user_id,
    full_name,
    whatsapp,
    belt,
    degrees,
    status,
    plan_id,
    birth_date,
    guardian_name,
    requested_payment_method,
    requested_installments,
    payment_review_status,
    pending_family_group_id,
    pending_family_invite_code,
    registration_audience,
    requested_training_days,
    requested_billing_period,
    billing_period_status
  ) VALUES (
    _academy_id,
    _user_id,
    _full_name_trimmed,
    _clean_wa,
    _belt_val,
    0,
    'pendente_aprovacao'::public.student_status,
    _plan_id,
    _birth_date,
    _guardian_trimmed,
    _method,
    _installments_final,
    _review_status,
    _family_id,
    CASE WHEN _family_id IS NOT NULL THEN _invite ELSE NULL END,
    _audience,
    _days,
    NULL,
    _period_status
  )
  ON CONFLICT (profile_user_id) DO UPDATE
    SET academy_id = EXCLUDED.academy_id,
        full_name = EXCLUDED.full_name,
        whatsapp = EXCLUDED.whatsapp,
        belt = EXCLUDED.belt,
        plan_id = EXCLUDED.plan_id,
        birth_date = EXCLUDED.birth_date,
        guardian_name = EXCLUDED.guardian_name,
        requested_payment_method = EXCLUDED.requested_payment_method,
        requested_installments = EXCLUDED.requested_installments,
        payment_review_status = EXCLUDED.payment_review_status,
        pending_family_group_id = EXCLUDED.pending_family_group_id,
        pending_family_invite_code = EXCLUDED.pending_family_invite_code,
        registration_audience = EXCLUDED.registration_audience,
        requested_training_days = EXCLUDED.requested_training_days,
        requested_billing_period = EXCLUDED.requested_billing_period,
        billing_period_status = EXCLUDED.billing_period_status,
        status = 'pendente_aprovacao'::public.student_status,
        updated_at = now();

  SELECT s.id INTO _student_id
  FROM public.students s
  WHERE s.profile_user_id = _user_id
  LIMIT 1;

  IF _student_id IS NULL THEN
    RAISE EXCEPTION 'Não foi possível criar o registro do aluno' USING ERRCODE = 'P0001';
  END IF;

  IF _clean_tax IS NOT NULL AND _clean_tax <> '' THEN
    INSERT INTO public.student_billing_profiles (student_id, tax_id)
    VALUES (_student_id, _clean_tax)
    ON CONFLICT (student_id) DO UPDATE
      SET tax_id = EXCLUDED.tax_id,
          updated_at = now();
  END IF;

  IF _family_id IS NOT NULL THEN
    IF _family_mode_final = 'create' THEN
      UPDATE public.family_groups
      SET financial_responsible_student_id = _student_id,
          updated_at = now()
      WHERE id = _family_id;
    END IF;

    INSERT INTO public.family_members (
      family_group_id, student_id, relationship, status, joined_at
    ) VALUES (
      _family_id,
      _student_id,
      COALESCE(NULLIF(left(btrim(COALESCE(_family_relationship, '')), 40), ''), 'integrante'),
      'pendente',
      NULL
    )
    ON CONFLICT (family_group_id, student_id) DO UPDATE
      SET relationship = EXCLUDED.relationship,
          status = 'pendente',
          updated_at = now();
  END IF;

  
  IF COALESCE(_require_image_consent, FALSE) THEN
    PERFORM public.record_image_consent_internal(
      _student_id,
      _image_decision,
      COALESCE(_image_read_confirmed, FALSE),
      _image_actor_name,
      _image_actor_role,
      _image_relationship,
      _image_document,
      _image_contact,
      COALESCE(_image_legal_authority, FALSE),
      _image_term_version,
      COALESCE(_image_origin, 'inscricao_publica'),
      NULL
    );
  END IF;

  RETURN _student_id;
END;
$function$;

DROP FUNCTION IF EXISTS public.complete_student_registration_atomic(
  uuid, uuid, text, text, text, text, uuid, date, text, text, integer, text, text, text, text, text, integer, text, text, text, text, integer
);


REVOKE ALL ON FUNCTION public.complete_student_registration_atomic(
  uuid, uuid, text, text, text, text, uuid, date, text, text, integer, text, text, text, text, text, integer, text, text, text, text, integer,
  boolean, text, text, text, text, text, text, boolean, text, text, boolean
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_student_registration_atomic(
  uuid, uuid, text, text, text, text, uuid, date, text, text, integer, text, text, text, text, text, integer, text, text, text, text, integer,
  boolean, text, text, text, text, text, text, boolean, text, text, boolean
) TO service_role;

CREATE OR REPLACE FUNCTION public.register_family_wizard_atomic(
  _user_id UUID,
  _academy_id UUID,
  _full_name TEXT,
  _whatsapp TEXT,
  _belt TEXT DEFAULT 'Branca',
  _tax_id TEXT DEFAULT NULL,
  _plan_id UUID DEFAULT NULL,
  _birth_date DATE DEFAULT NULL,
  _guardian_name TEXT DEFAULT NULL,
  _payment_method TEXT DEFAULT NULL,
  _installments INTEGER DEFAULT NULL,
  _family_name TEXT DEFAULT NULL,
  _financial_responsible_email TEXT DEFAULT NULL,
  _responsible_weekly_frequency INTEGER DEFAULT NULL,
  _members JSONB DEFAULT '[]'::jsonb,
  _responsible_trains BOOLEAN DEFAULT TRUE,
  _degrees INTEGER DEFAULT 0,
  _require_image_consent BOOLEAN DEFAULT FALSE,
  _image_decision TEXT DEFAULT NULL,
  _image_read_confirmed BOOLEAN DEFAULT FALSE,
  _image_actor_name TEXT DEFAULT NULL,
  _image_actor_role TEXT DEFAULT NULL,
  _image_relationship TEXT DEFAULT NULL,
  _image_document TEXT DEFAULT NULL,
  _image_contact TEXT DEFAULT NULL,
  _image_legal_authority BOOLEAN DEFAULT FALSE,
  _image_term_version TEXT DEFAULT NULL,
  _image_origin TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _clean_wa TEXT;
  _full_name_trimmed TEXT;
  _guardian_trimmed TEXT;
  _belt_val TEXT;
  _degrees_val INTEGER;
  _clean_tax TEXT;
  _family_on BOOLEAN := FALSE;
  _plan public.plans%ROWTYPE;
  _method TEXT;
  _installments_final INTEGER;
  _review_status TEXT := 'nao_aplicavel';
  _invite TEXT;
  _family_id UUID;
  _resp_student_id UUID := NULL;
  _member JSONB;
  _member_name TEXT;
  _member_birth DATE;
  _member_notes TEXT;
  _member_freq INTEGER;
  _member_belt TEXT;
  _member_degrees INTEGER;
  _member_rel TEXT;
  _member_guardian TEXT;
  _existing_id UUID;
  _new_student_id UUID;
  _member_ids UUID[] := ARRAY[]::UUID[];
  _member_count INTEGER := 0;
  _resp_freq INTEGER;
  _trains BOOLEAN := COALESCE(_responsible_trains, TRUE);
  _covered INTEGER;
  _members_len INTEGER := 0;
BEGIN
  IF _user_id IS NULL OR _academy_id IS NULL THEN
    RAISE EXCEPTION 'user_id e academy_id são obrigatórios' USING ERRCODE = 'P0001';
  END IF;

  _full_name_trimmed := left(btrim(COALESCE(_full_name, '')), 120);
  IF length(_full_name_trimmed) < 3 THEN
    RAISE EXCEPTION 'Informe o nome do responsável financeiro' USING ERRCODE = 'P0001';
  END IF;

  _clean_wa := regexp_replace(btrim(COALESCE(_whatsapp, '')), '[^0-9]', '', 'g');
  IF length(_clean_wa) <> 11 THEN
    RAISE EXCEPTION 'WhatsApp do responsável inválido' USING ERRCODE = 'P0001';
  END IF;

  _guardian_trimmed := NULLIF(left(btrim(COALESCE(_guardian_name, '')), 120), '');
  _clean_tax := NULLIF(regexp_replace(btrim(COALESCE(_tax_id, '')), '[^0-9]', '', 'g'), '');
  IF _clean_tax IS NULL OR length(_clean_tax) NOT IN (11, 14) THEN
    RAISE EXCEPTION 'CPF/CNPJ de cobrança obrigatório para o plano familiar' USING ERRCODE = 'P0001';
  END IF;

  IF _birth_date IS NULL THEN
    RAISE EXCEPTION 'Data de nascimento do responsável é obrigatória' USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(s.family_plans_enabled, FALSE)
    INTO _family_on
  FROM public.academy_billing_settings s
  WHERE s.academy_id = _academy_id;

  IF NOT COALESCE(_family_on, FALSE) THEN
    RAISE EXCEPTION 'Planos familiares não estão habilitados nesta academia' USING ERRCODE = 'P0001';
  END IF;

  IF _plan_id IS NULL THEN
    _method := NULL;
    _installments_final := NULL;
    _review_status := 'nao_aplicavel';
    _covered := NULL;
  ELSE
  SELECT * INTO _plan
  FROM public.plans
  WHERE id = _plan_id
    AND academy_id = _academy_id
    AND active = TRUE;

  IF _plan.id IS NULL THEN
    RAISE EXCEPTION 'Plano inválido ou inativo' USING ERRCODE = 'P0001';
  END IF;

  IF COALESCE(_plan.audience, 'normal') <> 'familia' THEN
    RAISE EXCEPTION 'Selecione um plano do catálogo familiar oficial' USING ERRCODE = 'P0001';
  END IF;

  IF COALESCE(_plan.billing_mode, '') <> 'machine_prepaid' THEN
    RAISE EXCEPTION 'Contrato familiar exige plano machine_prepaid' USING ERRCODE = 'P0001';
  END IF;

  _covered := CASE COALESCE(_plan.category, '')
    WHEN 'familia_1' THEN 1
    WHEN 'familia_2' THEN 2
    WHEN 'familia_3' THEN 3
    ELSE NULLIF(substring(_plan.name from 'Plano Familiar ([123])'), '')::integer
  END;

  IF _covered IS NULL OR _covered NOT IN (1, 2, 3) THEN
    RAISE EXCEPTION 'Modelo familiar inválido (use Plano Familiar 1, 2 ou 3)' USING ERRCODE = 'P0001';
  END IF;

  IF COALESCE(_plan.training_days_per_week, 0) NOT IN (1, 2, 3, 5) THEN
    RAISE EXCEPTION 'Frequência do plano familiar inválida' USING ERRCODE = 'P0001';
  END IF;

  IF COALESCE(_plan.package_total_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'Plano familiar sem preço de pacote configurado' USING ERRCODE = 'P0001';
  END IF;

  -- Family packages always await admin payment confirmation (never auto-paid).
  _method := NULLIF(btrim(COALESCE(_payment_method, '')), '');
  IF _method IS NULL OR _method NOT IN ('cartao_credito', 'cartao_debito', 'pix', 'dinheiro') THEN
    RAISE EXCEPTION 'Informe a forma de pagamento do pacote.' USING ERRCODE = 'P0001';
  END IF;
  _installments_final := COALESCE(_installments, 1);
  IF _method <> 'cartao_credito' THEN
    _installments_final := 1;
  ELSIF COALESCE(_plan.allows_installments, FALSE) IS NOT TRUE THEN
    _installments_final := 1;
  ELSIF _installments_final < 1 OR _installments_final > COALESCE(_plan.max_installments, 1) THEN
    RAISE EXCEPTION 'Quantidade de parcelas inválida para este plano.' USING ERRCODE = 'P0001';
  END IF;
  _review_status := 'aguardando_conferencia';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.student_billing_profiles sbp WHERE sbp.tax_id = _clean_tax
  ) OR EXISTS (
    SELECT 1 FROM public.family_groups fg
    WHERE fg.financial_responsible_tax_id = _clean_tax
      AND fg.status IN ('pendente', 'ativo')
  ) THEN
    RAISE EXCEPTION 'Este CPF/CNPJ já está cadastrado.' USING ERRCODE = '23505';
  END IF;

  _invite := public.generate_family_invite_code();
  INSERT INTO public.family_groups (
    academy_id, name, invite_code,
    financial_responsible_name,
    financial_responsible_tax_id,
    financial_responsible_phone,
    financial_responsible_email,
    estimated_member_count,
    status
  ) VALUES (
    _academy_id,
    COALESCE(
      NULLIF(left(btrim(COALESCE(_family_name, '')), 120), ''),
      'Família ' || _full_name_trimmed
    ),
    _invite,
    _full_name_trimmed,
    _clean_tax,
    _clean_wa,
    NULLIF(left(btrim(COALESCE(_financial_responsible_email, '')), 160), ''),
    1,
    'pendente'
  )
  RETURNING id INTO _family_id;

  INSERT INTO public.profiles (user_id, academy_id, full_name, whatsapp)
  VALUES (_user_id, _academy_id, _full_name_trimmed, _clean_wa)
  ON CONFLICT (user_id) DO UPDATE
    SET academy_id = EXCLUDED.academy_id,
        full_name  = EXCLUDED.full_name,
        whatsapp   = EXCLUDED.whatsapp,
        updated_at = now();

  INSERT INTO public.user_roles (user_id, role)
  VALUES (_user_id, 'aluno'::public.app_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  IF _trains THEN
    _belt_val := COALESCE(NULLIF(btrim(COALESCE(_belt, '')), ''), 'Branca');
    _degrees_val := COALESCE(_degrees, 0);
    IF _degrees_val < 0 OR _degrees_val > 4 THEN
      RAISE EXCEPTION 'Quantidade de graus do responsável inválida (0 a 4)' USING ERRCODE = 'P0001';
    END IF;
    _resp_freq := COALESCE(
      NULLIF(_responsible_weekly_frequency, 0),
      _plan.training_days_per_week,
      3
    );
    IF _resp_freq < 1 OR _resp_freq > 7 THEN
      _resp_freq := COALESCE(_plan.training_days_per_week, 3);
    END IF;

    INSERT INTO public.students (
      academy_id, profile_user_id, full_name, whatsapp, email, belt, degrees, status, plan_id,
      birth_date, guardian_name, requested_payment_method, requested_installments,
      payment_review_status, pending_family_group_id, pending_family_invite_code
    ) VALUES (
      _academy_id, _user_id, _full_name_trimmed, _clean_wa,
      NULLIF(left(btrim(COALESCE(_financial_responsible_email, '')), 160), ''),
      _belt_val, _degrees_val, 'pendente_aprovacao'::public.student_status, _plan_id,
      _birth_date, _guardian_trimmed, _method, _installments_final, _review_status, _family_id, _invite
    )
    ON CONFLICT (profile_user_id) DO UPDATE
      SET academy_id = EXCLUDED.academy_id,
          full_name = EXCLUDED.full_name,
          whatsapp = EXCLUDED.whatsapp,
          email = EXCLUDED.email,
          belt = EXCLUDED.belt,
          degrees = EXCLUDED.degrees,
          plan_id = EXCLUDED.plan_id,
          birth_date = EXCLUDED.birth_date,
          guardian_name = EXCLUDED.guardian_name,
          requested_payment_method = EXCLUDED.requested_payment_method,
          requested_installments = EXCLUDED.requested_installments,
          payment_review_status = EXCLUDED.payment_review_status,
          pending_family_group_id = EXCLUDED.pending_family_group_id,
          pending_family_invite_code = EXCLUDED.pending_family_invite_code,
          status = 'pendente_aprovacao'::public.student_status,
          updated_at = now();

    SELECT s.id INTO _resp_student_id
    FROM public.students s
    WHERE s.profile_user_id = _user_id
    LIMIT 1;

    IF _resp_student_id IS NULL THEN
      RAISE EXCEPTION 'Não foi possível criar o aluno do responsável' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.student_billing_profiles (student_id, tax_id)
    VALUES (_resp_student_id, _clean_tax)
    ON CONFLICT (student_id) DO UPDATE
      SET tax_id = EXCLUDED.tax_id, updated_at = now();

    UPDATE public.family_groups
    SET financial_responsible_student_id = _resp_student_id, updated_at = now()
    WHERE id = _family_id;

    INSERT INTO public.family_members (
      family_group_id, student_id, relationship, status, joined_at,
      requested_weekly_frequency, notes
    ) VALUES (
      _family_id, _resp_student_id, 'responsável', 'pendente', NULL, _resp_freq, NULL
    )
    ON CONFLICT (family_group_id, student_id) DO UPDATE
      SET relationship = 'responsável',
          status = 'pendente',
          requested_weekly_frequency = EXCLUDED.requested_weekly_frequency,
          updated_at = now();

    _member_ids := array_append(_member_ids, _resp_student_id);
    _member_count := 1;
  END IF;

  IF _members IS NULL OR jsonb_typeof(_members) <> 'array' THEN
    _members_len := 0;
  ELSE
    _members_len := jsonb_array_length(_members);
  END IF;

  -- Family 1 + holder trains may have zero additional members.
  IF _plan_id IS NULL THEN
    IF _members_len < 1 AND NOT _trains THEN
      RAISE EXCEPTION 'Inclua ao menos um integrante além do responsável financeiro'
        USING ERRCODE = 'P0001';
    END IF;
  ELSIF _members_len < 1 AND NOT (_trains AND _covered = 1) THEN
    RAISE EXCEPTION 'Inclua ao menos um integrante além do responsável financeiro'
      USING ERRCODE = 'P0001';
  END IF;

  FOR _member IN SELECT * FROM jsonb_array_elements(COALESCE(_members, '[]'::jsonb))
  LOOP
    _existing_id := NULLIF((_member->>'existing_student_id')::text, '')::uuid;
    _member_name := left(btrim(COALESCE(_member->>'full_name', '')), 120);
    _member_notes := NULLIF(left(btrim(COALESCE(_member->>'notes', '')), 500), '');
    _member_rel := COALESCE(NULLIF(left(btrim(COALESCE(_member->>'relationship', '')), 40), ''), 'integrante');
    -- Dependents: ignore client guardian_name; derive from family holder below.
    _member_guardian := NULL;
    _member_freq := NULLIF((_member->>'training_days')::text, '')::integer;
    IF _member_freq IS NOT NULL AND (_member_freq < 1 OR _member_freq > 7) THEN
      _member_freq := NULL;
    END IF;
    IF _member_freq IS NULL AND _plan_id IS NOT NULL THEN
      _member_freq := COALESCE(_plan.training_days_per_week, 3);
    END IF;
    _member_belt := COALESCE(NULLIF(btrim(COALESCE(_member->>'belt', '')), ''), 'Branca');
    BEGIN
      _member_degrees := COALESCE(NULLIF((_member->>'degrees')::text, '')::integer, 0);
    EXCEPTION WHEN OTHERS THEN
      _member_degrees := 0;
    END;
    IF _member_degrees < 0 OR _member_degrees > 4 THEN
      RAISE EXCEPTION 'Quantidade de graus do integrante inválida (0 a 4)' USING ERRCODE = 'P0001';
    END IF;

    IF (_member->>'birth_date') IS NOT NULL AND btrim(_member->>'birth_date') <> '' THEN
      _member_birth := (_member->>'birth_date')::date;
    ELSE
      _member_birth := NULL;
    END IF;

    IF _existing_id IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.students s
        WHERE s.id = _existing_id AND s.academy_id = _academy_id
      ) THEN
        RAISE EXCEPTION 'Aluno existente inválido para vínculo familiar' USING ERRCODE = 'P0001';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.family_members fm
        WHERE fm.student_id = _existing_id AND fm.status = 'ativo'
      ) THEN
        RAISE EXCEPTION 'Aluno já vinculado a outra família ativa' USING ERRCODE = 'P0001';
      END IF;
      IF _existing_id = ANY (_member_ids) THEN
        CONTINUE;
      END IF;

      UPDATE public.students
      SET
        plan_id = _plan_id,
        pending_family_group_id = _family_id,
        payment_review_status = CASE
          WHEN _review_status = 'aguardando_conferencia' THEN 'aguardando_conferencia'
          ELSE payment_review_status
        END,
        requested_payment_method = COALESCE(_method, requested_payment_method),
        requested_installments = COALESCE(_installments_final, requested_installments),
        updated_at = now()
      WHERE id = _existing_id;

      INSERT INTO public.family_members (
        family_group_id, student_id, relationship, status, joined_at,
        requested_weekly_frequency, notes
      ) VALUES (
        _family_id, _existing_id, _member_rel, 'pendente', NULL, _member_freq, _member_notes
      )
      ON CONFLICT (family_group_id, student_id) DO UPDATE
        SET status = 'pendente',
            relationship = EXCLUDED.relationship,
            requested_weekly_frequency = EXCLUDED.requested_weekly_frequency,
            notes = EXCLUDED.notes,
            updated_at = now();

      _member_ids := array_append(_member_ids, _existing_id);
      _member_count := _member_count + 1;
      CONTINUE;
    END IF;

    IF length(COALESCE(_member_name, '')) < 3 THEN
      RAISE EXCEPTION 'Informe o nome de cada integrante' USING ERRCODE = 'P0001';
    END IF;
    IF _member_birth IS NULL THEN
      RAISE EXCEPTION 'Informe a data de nascimento de cada integrante' USING ERRCODE = 'P0001';
    END IF;

    -- Menor: responsável legal identificado na manifestação individual.
    IF EXTRACT(YEAR FROM age(CURRENT_DATE, _member_birth))::INTEGER < 18 THEN
      _member_guardian := COALESCE(
        NULLIF(left(btrim(COALESCE(_member->'image_consent'->>'actor_name', '')), 120), ''),
        NULLIF(left(btrim(COALESCE(_member->>'guardian_name', '')), 120), ''),
        _full_name_trimmed
      );
    ELSE
      _member_guardian := NULL;
    END IF;

    INSERT INTO public.students (
      academy_id, profile_user_id, full_name, whatsapp, email, belt, degrees, status, plan_id,
      birth_date, guardian_name, requested_payment_method, requested_installments,
      payment_review_status, pending_family_group_id
    ) VALUES (
      _academy_id, NULL, _member_name, '', NULL, _member_belt, _member_degrees,
      'pendente_aprovacao'::public.student_status, _plan_id, _member_birth, _member_guardian,
      _method, _installments_final, _review_status, _family_id
    )
    RETURNING id INTO _new_student_id;

    INSERT INTO public.family_members (
      family_group_id, student_id, relationship, status, joined_at,
      requested_weekly_frequency, notes
    ) VALUES (
      _family_id, _new_student_id, _member_rel, 'pendente', NULL, _member_freq, _member_notes
    );

    _member_ids := array_append(_member_ids, _new_student_id);
    _member_count := _member_count + 1;

    IF COALESCE(_require_image_consent, FALSE) THEN
      IF NULLIF(_member->'image_consent'->>'decision', '') IS NULL THEN
        RAISE EXCEPTION 'Cada integrante precisa registrar a própria manifestação de uso de imagem.'
          USING ERRCODE = 'P0001';
      END IF;
      PERFORM public.record_image_consent_internal(
        _new_student_id,
        _member->'image_consent'->>'decision',
        COALESCE((_member->'image_consent'->>'read_confirmed')::boolean, FALSE),
        COALESCE(NULLIF(_member->'image_consent'->>'actor_name', ''), _member_name),
        COALESCE(
          NULLIF(_member->'image_consent'->>'actor_role', ''),
          CASE
            WHEN EXTRACT(YEAR FROM age(CURRENT_DATE, _member_birth))::INTEGER < 18 THEN 'responsavel'
            ELSE 'aluno'
          END
        ),
        NULLIF(_member->'image_consent'->>'relationship', ''),
        NULLIF(_member->'image_consent'->>'document', ''),
        NULLIF(_member->'image_consent'->>'contact', ''),
        COALESCE((_member->'image_consent'->>'legal_authority_confirmed')::boolean, FALSE),
        NULLIF(_member->'image_consent'->>'term_version', ''),
        COALESCE(_image_origin, 'inscricao_publica'),
        NULL
      );
    END IF;
  END LOOP;

  IF _member_count < 1 THEN
    RAISE EXCEPTION 'Inclua ao menos um praticante na família' USING ERRCODE = 'P0001';
  END IF;

  IF _covered IS NOT NULL AND _member_count <> _covered THEN
    RAISE EXCEPTION
      'O Plano Familiar % cobre exatamente % praticante(s). Quantidade atual: %.',
      _covered, _covered, _member_count
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.family_groups
  SET estimated_member_count = _member_count, updated_at = now()
  WHERE id = _family_id;


  IF COALESCE(_require_image_consent, FALSE) AND _resp_student_id IS NOT NULL THEN
    PERFORM public.record_image_consent_internal(
      _resp_student_id, _image_decision, COALESCE(_image_read_confirmed, FALSE),
      _image_actor_name, _image_actor_role, _image_relationship, _image_document,
      _image_contact, COALESCE(_image_legal_authority, FALSE), _image_term_version,
      COALESCE(_image_origin, 'inscricao_publica'), NULL
    );
  END IF;



  RETURN jsonb_build_object(
    'family_group_id', _family_id,
    'responsible_student_id', _resp_student_id,
    'responsible_trains', _trains,
    'invite_code', _invite,
    'member_student_ids', to_jsonb(_member_ids),
    'member_count', _member_count,
    'covered_practitioners', _covered,
    'package_total_amount', CASE WHEN _plan_id IS NULL THEN NULL ELSE _plan.package_total_amount END
  );
END;
$$;

DROP FUNCTION IF EXISTS public.register_family_wizard_atomic(
  UUID, UUID, TEXT, TEXT, TEXT, TEXT, UUID, DATE, TEXT, TEXT, INTEGER, TEXT, TEXT, INTEGER, JSONB, BOOLEAN, INTEGER
);
REVOKE ALL ON FUNCTION public.register_family_wizard_atomic(
  UUID, UUID, TEXT, TEXT, TEXT, TEXT, UUID, DATE, TEXT, TEXT, INTEGER, TEXT, TEXT, INTEGER, JSONB, BOOLEAN, INTEGER,
  BOOLEAN, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_family_wizard_atomic(
  UUID, UUID, TEXT, TEXT, TEXT, TEXT, UUID, DATE, TEXT, TEXT, INTEGER, TEXT, TEXT, INTEGER, JSONB, BOOLEAN, INTEGER,
  BOOLEAN, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT
) TO service_role;


CREATE OR REPLACE FUNCTION public.confirm_individual_prepaid_payment(
  _student_id UUID,
  _plan_id UUID,
  _starts_on DATE,
  _payment_method TEXT,
  _installments INTEGER,
  _total_amount NUMERIC DEFAULT NULL,
  _machine_reference TEXT DEFAULT NULL,
  _notes TEXT DEFAULT NULL,
  _confirmation_meta JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _student public.students%ROWTYPE;
  _plan public.plans%ROWTYPE;
  _contract_id UUID;
  _ends DATE;
  _months DATE[];
  _month DATE;
  _amount NUMERIC(10,2);
  _expected_total NUMERIC(10,2);
  _installments_final INTEGER;
  _duration INTEGER;
  _weekly INTEGER;
BEGIN
  SELECT * INTO _student FROM public.students WHERE id = _student_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aluno não encontrado';
  END IF;

  IF NOT public.is_admin_only(_student.academy_id) THEN
    RAISE EXCEPTION 'Apenas administrador pode confirmar pagamento';
  END IF;

  IF _student.approved_at IS NULL THEN
    RAISE EXCEPTION 'Aprove o cadastro antes de confirmar o pagamento'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO _plan FROM public.plans WHERE id = _plan_id AND academy_id = _student.academy_id;
  IF NOT FOUND OR _plan.active IS NOT TRUE THEN
    RAISE EXCEPTION 'Plano inválido ou inativo';
  END IF;

  IF _plan.billing_mode NOT IN ('machine_prepaid', 'machine_dropin', 'asaas_monthly') THEN
    RAISE EXCEPTION 'Plano não permite confirmação manual de pagamento';
  END IF;

  IF _plan.billing_mode = 'asaas_monthly'
     AND COALESCE(_student.payment_review_status, '') <> 'aguardando_conferencia' THEN
    RAISE EXCEPTION 'Mensal Asaas sem intenção de maquininha não usa confirmação manual';
  END IF;

  IF _payment_method NOT IN ('cartao_credito', 'cartao_debito', 'pix', 'dinheiro') THEN
    RAISE EXCEPTION 'Forma de pagamento inválida';
  END IF;

  _installments_final := COALESCE(_installments, 1);
  IF _payment_method <> 'cartao_credito' THEN
    _installments_final := 1;
  ELSIF _plan.allows_installments IS NOT TRUE AND _plan.billing_mode <> 'asaas_monthly' THEN
    _installments_final := 1;
  ELSIF _installments_final < 1 OR _installments_final > COALESCE(NULLIF(_plan.max_installments, 0), 12) THEN
    RAISE EXCEPTION 'Quantidade de parcelas inválida para este plano';
  END IF;

  _duration := CASE
    WHEN COALESCE(_plan.duration_months, 0) > 0 THEN _plan.duration_months
    WHEN _plan.billing_mode = 'asaas_monthly' THEN 1
    ELSE 0
  END;

  -- Veteran prepaid: total must be monthly × months from catalog (ignore forged frontend totals)
  IF COALESCE(_plan.audience, '') = 'veterano'
     AND COALESCE(_plan.billing_mode, '') = 'machine_prepaid'
     AND _duration > 0 THEN
    _expected_total := ROUND(
      COALESCE(_plan.reference_monthly_price, _plan.monthly_price, 0) * _duration,
      2
    );
    IF ROUND(COALESCE(_plan.package_total_amount, 0), 2) <> _expected_total THEN
      RAISE EXCEPTION
        'Total contratual veterano inválido no catálogo: esperado R$%',
        _expected_total
        USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.enrollment_commercial_terms t
      WHERE t.student_id = _student_id AND t.status = 'applied' AND t.mode = 'custom'
    ) THEN
      SELECT ROUND(t.contracted_total, 2) INTO _amount
      FROM public.enrollment_commercial_terms t
      WHERE t.student_id = _student_id AND t.status = 'applied' AND t.mode = 'custom'
      ORDER BY t.created_at DESC
      LIMIT 1;
    ELSE
      IF _total_amount IS NOT NULL AND ROUND(_total_amount, 2) <> _expected_total THEN
        RAISE EXCEPTION
          'Total informado (R$%) difere do contrato oficial (R$%)',
          ROUND(_total_amount, 2), _expected_total
          USING ERRCODE = 'P0001';
      END IF;
      _amount := _expected_total;
    END IF;
  ELSE
    IF EXISTS (
      SELECT 1 FROM public.enrollment_commercial_terms t
      WHERE t.student_id = _student_id AND t.status = 'applied' AND t.mode = 'custom'
    ) THEN
      SELECT ROUND(t.contracted_total, 2) INTO _amount
      FROM public.enrollment_commercial_terms t
      WHERE t.student_id = _student_id AND t.status = 'applied' AND t.mode = 'custom'
      ORDER BY t.created_at DESC
      LIMIT 1;
      IF _total_amount IS NOT NULL AND ROUND(_total_amount, 2) <> _amount THEN
        RAISE EXCEPTION 'Valor divergente do valor negociado registrado pelo administrador.'
          USING ERRCODE = 'P0001';
      END IF;
    ELSE
      _amount := COALESCE(_total_amount, _plan.package_total_amount, _plan.monthly_price);
    END IF;
  END IF;

  IF _amount IS NULL OR _amount < 0 THEN
    RAISE EXCEPTION 'Valor total inválido';
  END IF;

  SELECT c.id INTO _contract_id
  FROM public.student_contracts c
  WHERE c.student_id = _student_id
    AND c.contract_status = 'ativo'
    AND c.payment_status = 'pago'
  LIMIT 1;

  IF _contract_id IS NOT NULL THEN
    RETURN _contract_id;
  END IF;

  _ends := public.prepaid_ends_on(_starts_on, _duration);
  _months := public.prepaid_coverage_months(_starts_on, _duration);

  -- Frequency: prefer student request (veteran signup); else plan days
  _weekly := COALESCE(_student.requested_training_days, _plan.training_days_per_week);

  INSERT INTO public.student_contracts (
    academy_id, student_id, family_group_id, plan_id,
    starts_on, ends_on, duration_months, weekly_frequency,
    reference_monthly_amount, total_amount,
    payment_method, installments,
    payment_status, contract_status,
    approved_at, approved_by,
    payment_confirmed_at, payment_confirmed_by,
    confirmation_meta
  ) VALUES (
    _student.academy_id, _student_id, NULL, _plan.id,
    _starts_on, _ends, _duration, _weekly,
    COALESCE(_plan.reference_monthly_price, _plan.monthly_price), _amount,
    _payment_method, _installments_final,
    'pago',
    CASE WHEN _duration > 0 THEN 'ativo' ELSE 'expirado' END,
    COALESCE(_student.approved_at, now()), COALESCE(_student.approved_by, auth.uid()),
    now(), auth.uid(),
    COALESCE(_confirmation_meta, '{}'::jsonb) || jsonb_build_object('channel', 'machine_admin_confirm')
  )
  RETURNING id INTO _contract_id;

  INSERT INTO public.contract_payments (
    contract_id, amount, payment_method, installments,
    machine_reference, action, notes, confirmed_by, confirmation_meta
  ) VALUES (
    _contract_id, _amount, _payment_method, _installments_final,
    _machine_reference, 'confirm', _notes, auth.uid(), COALESCE(_confirmation_meta, '{}'::jsonb)
  );

  IF _duration > 0 THEN
    FOREACH _month IN ARRAY _months LOOP
      INSERT INTO public.student_contract_months (
        contract_id, student_id, academy_id, reference_month, status, source, paid_at
      ) VALUES (
        _contract_id, _student_id, _student.academy_id, _month, 'pago', 'individual', now()
      )
      ON CONFLICT (contract_id, student_id, reference_month) DO NOTHING;
    END LOOP;
  END IF;

  UPDATE public.students
  SET
    status = 'ativo',
    plan_id = _plan.id,
    payment_review_status = 'confirmado',
    requested_payment_method = _payment_method,
    requested_installments = _installments_final,
    billing_period_status = CASE
      WHEN billing_period_status = 'aguardando_escolha' THEN 'escolhido'
      ELSE billing_period_status
    END,
    updated_at = now()
  WHERE id = _student_id;

  RETURN _contract_id;
END;
$$;




