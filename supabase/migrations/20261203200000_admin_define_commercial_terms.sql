-- Condições comerciais (plano oficial ou personalizado) em todos os caminhos administrativos.
-- Não cria, altera ou remove contratos, pagamentos, cobranças ou itens do catálogo.
-- Condições anteriores permanecem gravadas com status 'superseded'.

CREATE OR REPLACE FUNCTION public.student_commercial_family_id(_student_id UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT s.pending_family_group_id FROM public.students s WHERE s.id = _student_id),
    (
      SELECT fm.family_group_id
      FROM public.family_members fm
      WHERE fm.student_id = _student_id
        AND fm.status = 'ativo'
      ORDER BY fm.updated_at DESC NULLS LAST
      LIMIT 1
    )
  );
$$;

REVOKE ALL ON FUNCTION public.student_commercial_family_id(UUID) FROM PUBLIC, anon, authenticated;


CREATE OR REPLACE FUNCTION public.define_student_commercial_terms(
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
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _student public.students%ROWTYPE;
  _plan public.plans%ROWTYPE;
  _family UUID;
  _members INTEGER;
  _covered INTEGER;
  _custom BOOLEAN;
  _duration INTEGER;
  _catalog_total NUMERIC(12,2) := 0;
  _catalog_monthly NUMERIC(12,2) := 0;
  _contracted NUMERIC(12,2);
  _monthly NUMERIC(12,2);
  _review TEXT;
  _installments_final INTEGER;
  _billing_mode TEXT;
  _frequency INTEGER;
  _name TEXT;
  _period TEXT;
  _term_id UUID;
BEGIN
  SELECT * INTO _student FROM public.students WHERE id = _student_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aluno não encontrado' USING ERRCODE = 'P0001';
  END IF;
  IF NOT public.is_admin_only(_student.academy_id) THEN
    RAISE EXCEPTION 'Somente administrador pode definir condições comerciais.' USING ERRCODE = '42501';
  END IF;
  IF _student.status = 'rejeitado'::public.student_status THEN
    RAISE EXCEPTION 'Cadastro rejeitado não recebe plano.' USING ERRCODE = 'P0001';
  END IF;
  IF _payment_method IS NULL OR _payment_method NOT IN ('pix', 'boleto', 'cartao_credito', 'cartao_debito', 'dinheiro') THEN
    RAISE EXCEPTION 'Forma de pagamento não suportada.' USING ERRCODE = 'P0001';
  END IF;
  IF _due_day IS NOT NULL AND (_due_day < 1 OR _due_day > 28) THEN
    RAISE EXCEPTION 'O dia de vencimento deve estar entre 1 e 28.' USING ERRCODE = 'P0001';
  END IF;

  _family := public.student_commercial_family_id(_student.id);
  _custom := _mode = 'custom' AND _plan_id IS NULL;

  IF _custom THEN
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
    _frequency := _weekly_frequency;
    _name := left(btrim(_plan_name), 120);
    _billing_mode := CASE WHEN _payment_method = 'boleto' THEN 'asaas_monthly' ELSE 'machine_prepaid' END;
    IF _payment_method = 'boleto' THEN
      _installments_final := NULL;
      _monthly := _contracted;
    ELSE
      _installments_final := CASE WHEN _payment_method = 'cartao_credito' THEN COALESCE(_installments, 1) ELSE 1 END;
      IF _installments_final < 1 OR _installments_final > 12 THEN
        RAISE EXCEPTION 'Quantidade de parcelas inválida.' USING ERRCODE = 'P0001';
      END IF;
      _monthly := ROUND(_contracted / _duration, 2);
    END IF;
  ELSE
    SELECT * INTO _plan FROM public.plans
    WHERE id = _plan_id AND academy_id = _student.academy_id AND active IS TRUE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Plano inválido ou inativo.' USING ERRCODE = 'P0001';
    END IF;
    IF _family IS NOT NULL AND COALESCE(_plan.audience, '') <> 'familia' THEN
      RAISE EXCEPTION 'Selecione um plano familiar oficial.' USING ERRCODE = 'P0001';
    END IF;
    IF _family IS NULL AND COALESCE(_plan.audience, '') = 'familia' THEN
      RAISE EXCEPTION 'Plano familiar não se aplica a este cadastro individual.' USING ERRCODE = 'P0001';
    END IF;
    IF _family IS NOT NULL THEN
      _covered := CASE COALESCE(_plan.category, '')
        WHEN 'familia_1' THEN 1
        WHEN 'familia_2' THEN 2
        WHEN 'familia_3' THEN 3
        ELSE NULL
      END;
      SELECT count(*) INTO _members
      FROM public.family_members fm
      WHERE fm.family_group_id = _family
        AND fm.status IN ('pendente', 'ativo');
      IF _covered IS NOT NULL AND _members > 0 AND _members <> _covered THEN
        RAISE EXCEPTION 'O Plano Familiar % cobre exatamente % praticante(s). Esta família tem %.',
          _covered, _covered, _members
          USING ERRCODE = 'P0001';
      END IF;
    END IF;
    IF COALESCE(_plan.billing_mode, '') IN ('machine_prepaid', 'machine_dropin') AND _payment_method = 'boleto' THEN
      RAISE EXCEPTION 'Esta forma de pagamento não é compatível com o plano.' USING ERRCODE = 'P0001';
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
      _monthly := CASE WHEN _mode = 'custom' THEN _contracted ELSE _catalog_monthly END;
      _contracted := _monthly;
    ELSE
      _installments_final := COALESCE(_installments, 1);
      IF _payment_method <> 'cartao_credito' THEN
        _installments_final := 1;
      ELSIF _installments_final < 1 OR _installments_final > GREATEST(COALESCE(_plan.max_installments, 1), 12) THEN
        RAISE EXCEPTION 'Quantidade de parcelas inválida.' USING ERRCODE = 'P0001';
      END IF;
      _monthly := ROUND(_contracted / _duration, 2);
    END IF;
    _frequency := _plan.training_days_per_week;
    _name := _plan.name;
    _billing_mode := _plan.billing_mode;
  END IF;

  _review := CASE WHEN _payment_method = 'boleto' THEN 'nao_aplicavel' ELSE 'aguardando_conferencia' END;
  _period := CASE _duration
    WHEN 1 THEN 'mensal'
    WHEN 3 THEN 'trimestral'
    WHEN 6 THEN 'semestral'
    WHEN 12 THEN 'anual'
    ELSE NULL
  END;

  UPDATE public.enrollment_commercial_terms t
  SET status = 'superseded'
  WHERE t.status = 'applied'
    AND (
      t.student_id = _student.id
      OR (_family IS NOT NULL AND t.family_group_id = _family)
    );

  INSERT INTO public.enrollment_commercial_terms (
    academy_id, student_id, family_group_id, mode, plan_id, plan_name_snapshot,
    audience_snapshot, category_snapshot, weekly_frequency, duration_months, billing_mode_snapshot,
    catalog_total_snapshot, catalog_monthly_snapshot, contracted_total, contracted_monthly,
    payment_method, installments, starts_on, due_day, notes, defined_by, status
  ) VALUES (
    _student.academy_id, _student.id, _family, _mode,
    CASE WHEN _custom THEN NULL ELSE _plan.id END,
    _name,
    CASE WHEN _custom THEN NULL ELSE _plan.audience END,
    CASE WHEN _custom THEN 'personalizado' ELSE COALESCE(_plan.category, _plan.plan_kind) END,
    _frequency, _duration, _billing_mode, _catalog_total, _catalog_monthly, _contracted, _monthly,
    _payment_method, _installments_final, _starts_on, _due_day,
    NULLIF(left(btrim(COALESCE(_notes, '')), 500), ''), auth.uid(), 'applied'
  )
  RETURNING id INTO _term_id;

  UPDATE public.students s
  SET
    plan_id = CASE WHEN _custom THEN NULL ELSE _plan.id END,
    requested_payment_method = _payment_method,
    requested_installments = _installments_final,
    requested_training_days = CASE
      WHEN s.id = _student.id OR _custom THEN COALESCE(_frequency, s.requested_training_days)
      ELSE s.requested_training_days
    END,
    payment_review_status = CASE
      WHEN s.status = 'pendente_aprovacao'::public.student_status THEN _review
      ELSE s.payment_review_status
    END,
    contracted_total_amount = _contracted,
    contracted_monthly_amount = CASE WHEN s.id = _student.id OR NOT _custom THEN _monthly ELSE NULL END,
    status = CASE
      WHEN s.status = 'pendente_aprovacao'::public.student_status
        AND s.approved_at IS NOT NULL
        AND _payment_method = 'boleto'
        THEN 'ativo'::public.student_status
      ELSE s.status
    END,
    requested_billing_period = CASE
      WHEN s.billing_period_status = 'aguardando_escolha' THEN COALESCE(_period, s.requested_billing_period)
      ELSE s.requested_billing_period
    END,
    billing_period_status = CASE
      WHEN s.billing_period_status = 'aguardando_escolha' THEN 'escolhido'
      ELSE s.billing_period_status
    END,
    commercial_defined_by = auth.uid(),
    commercial_defined_at = now(),
    updated_at = now()
  WHERE s.academy_id = _student.academy_id
    AND (
      s.id = _student.id
      OR (
        _family IS NOT NULL
        AND s.status IN ('pendente_aprovacao'::public.student_status, 'ativo'::public.student_status)
        AND (
          s.pending_family_group_id = _family
          OR s.id IN (
            SELECT fm.student_id
            FROM public.family_members fm
            WHERE fm.family_group_id = _family
              AND fm.status = 'ativo'
          )
        )
      )
    );

  RETURN _term_id;
END;
$$;

REVOKE ALL ON FUNCTION public.define_student_commercial_terms(UUID, TEXT, UUID, TEXT, INTEGER, NUMERIC, DATE, INTEGER, TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.define_student_commercial_terms(UUID, TEXT, UUID, TEXT, INTEGER, NUMERIC, DATE, INTEGER, TEXT, TEXT, INTEGER, INTEGER) TO authenticated;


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

  -- Demais integrantes de uma família já aprovada seguem as condições já aplicadas.
  IF _student.pending_family_group_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.enrollment_commercial_terms t
      WHERE t.family_group_id = _student.pending_family_group_id
        AND t.status = 'applied'
    )
    AND EXISTS (
      SELECT 1
      FROM public.students s2
      WHERE s2.pending_family_group_id = _student.pending_family_group_id
        AND s2.approved_at IS NOT NULL
    ) THEN
    PERFORM public.approve_student(_student.id, TRUE);
    RETURN;
  END IF;

  PERFORM public.define_student_commercial_terms(
    _student.id, _mode, _plan_id, _payment_method, _installments, _contracted_total,
    _starts_on, _due_day, _notes, _plan_name, _weekly_frequency, _duration_months
  );
  PERFORM public.approve_student(_student.id, TRUE);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_enrollment_with_terms(UUID, TEXT, UUID, TEXT, INTEGER, NUMERIC, DATE, INTEGER, TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_enrollment_with_terms(UUID, TEXT, UUID, TEXT, INTEGER, NUMERIC, DATE, INTEGER, TEXT, TEXT, INTEGER, INTEGER) TO authenticated;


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

  -- Veteran without any commercial condition: cadastral only, waits for the modality.
  IF COALESCE(_audience, '') = 'veterano'
    AND _plan_id_current IS NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.enrollment_commercial_terms t
      WHERE t.status = 'applied'
        AND (
          t.student_id = _student_id
          OR (_family_id IS NOT NULL AND t.family_group_id = _family_id)
        )
    ) THEN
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


-- Plano de catálogo (ou remoção) direto: o valor combinado anterior deixa de valer.
CREATE OR REPLACE FUNCTION public.update_student_plan(
  _student_id UUID,
  _plan_id    UUID DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _academy UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Não autenticado' USING ERRCODE = 'P0001';
  END IF;

  SELECT s.academy_id INTO _academy
  FROM public.students s
  WHERE s.id = _student_id;

  IF _academy IS NULL OR NOT public.is_admin_of_academy(_academy) THEN
    RAISE EXCEPTION 'Acesso negado: somente admin pode alterar o plano diretamente.'
      USING ERRCODE = 'P0001';
  END IF;

  IF _plan_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.plans p
      WHERE p.id = _plan_id
        AND p.academy_id = _academy
        AND p.active = TRUE
    ) THEN
      RAISE EXCEPTION 'Plano inválido ou inativo para esta academia.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  UPDATE public.students
  SET plan_id = _plan_id,
      contracted_total_amount = NULL,
      contracted_monthly_amount = NULL,
      updated_at = now()
  WHERE id = _student_id;

  UPDATE public.enrollment_commercial_terms
  SET status = 'superseded'
  WHERE student_id = _student_id
    AND status = 'applied';

  UPDATE public.student_plan_change_requests
  SET status = 'rejected'::public.plan_change_request_status,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
  WHERE student_id = _student_id
    AND status = 'pending'::public.plan_change_request_status;
END;
$$;

REVOKE ALL ON FUNCTION public.update_student_plan(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_student_plan(UUID, UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.update_student_plan(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_student_plan(UUID, UUID) TO service_role;


CREATE OR REPLACE FUNCTION public.approve_student_plan_change(_request_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _academy UUID;
  _student_id UUID;
  _requested_plan UUID;
  _status public.plan_change_request_status;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Não autenticado' USING ERRCODE = 'P0001';
  END IF;

  SELECT r.student_id, r.requested_plan_id, r.status, s.academy_id
  INTO _student_id, _requested_plan, _status, _academy
  FROM public.student_plan_change_requests r
  JOIN public.students s ON s.id = r.student_id
  WHERE r.id = _request_id;

  IF _student_id IS NULL THEN
    RAISE EXCEPTION 'Solicitação não encontrada' USING ERRCODE = 'P0001';
  END IF;

  IF NOT public.is_admin_of_academy(_academy) THEN
    RAISE EXCEPTION 'Acesso negado: somente admin pode aprovar mudança de plano.'
      USING ERRCODE = 'P0001';
  END IF;

  IF _status IS DISTINCT FROM 'pending'::public.plan_change_request_status THEN
    RAISE EXCEPTION 'Solicitação não está pendente.' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.plans p
    WHERE p.id = _requested_plan
      AND p.academy_id = _academy
      AND p.active = TRUE
  ) THEN
    RAISE EXCEPTION 'Plano solicitado inválido ou inativo.'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.students
  SET plan_id = _requested_plan,
      contracted_total_amount = NULL,
      contracted_monthly_amount = NULL,
      updated_at = now()
  WHERE id = _student_id;

  UPDATE public.enrollment_commercial_terms
  SET status = 'superseded'
  WHERE student_id = _student_id
    AND status = 'applied';

  UPDATE public.student_plan_change_requests
  SET status = 'approved'::public.plan_change_request_status,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
  WHERE id = _request_id
    AND status = 'pending'::public.plan_change_request_status;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Não foi possível aprovar a solicitação.' USING ERRCODE = 'P0001';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_student_plan_change(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.approve_student_plan_change(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.approve_student_plan_change(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_student_plan_change(UUID) TO service_role;

-- Admin-created registrations without a catalog plan (custom terms or veterans)
-- must not trip the public signup image consent guard.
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
  -- Keep registration's view of the setting stable for its whole transaction.
  -- Admin-created registrations never collect image consent here.
  IF _plan_id IS NULL AND COALESCE(_image_origin, 'inscricao_publica') <> 'cadastro_administrativo' THEN
    PERFORM pg_advisory_xact_lock_shared(1111708487, hashtext(_academy_id::text));
    IF COALESCE(_require_image_consent, FALSE) IS DISTINCT FROM public.image_consent_collection_enabled(_academy_id) THEN
      RAISE EXCEPTION 'Configuração de autorização alterada. Atualize a página e tente novamente.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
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
  -- Keep registration's view of the setting stable for its whole transaction.
  -- Admin-created registrations never collect image consent here.
  IF _plan_id IS NULL AND COALESCE(_image_origin, 'inscricao_publica') <> 'cadastro_administrativo' THEN
    PERFORM pg_advisory_xact_lock_shared(1111708487, hashtext(_academy_id::text));
    IF COALESCE(_require_image_consent, FALSE) IS DISTINCT FROM public.image_consent_collection_enabled(_academy_id) THEN
      RAISE EXCEPTION 'Configuração de autorização alterada. Atualize a página e tente novamente.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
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
