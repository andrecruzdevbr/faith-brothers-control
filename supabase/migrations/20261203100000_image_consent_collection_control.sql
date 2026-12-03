-- Collection is disabled until explicitly enabled by an academy administrator.
-- The audit and configuration are separate from, and never rewrite, consent history.
CREATE TABLE public.image_consent_collection_settings (
  academy_id UUID PRIMARY KEY REFERENCES public.academies(id),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID
);
CREATE TABLE public.image_consent_collection_audit (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  academy_id UUID NOT NULL REFERENCES public.academies(id),
  enabled BOOLEAN NOT NULL,
  actor_user_id UUID NOT NULL,
  reason TEXT NOT NULL CHECK (length(btrim(reason)) >= 10),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.image_consent_collection_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.image_consent_collection_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.image_consent_collection_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.image_consent_collection_audit FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.image_consent_collection_enabled(_academy_id UUID)
RETURNS BOOLEAN LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT COALESCE((SELECT enabled FROM public.image_consent_collection_settings WHERE academy_id = _academy_id), FALSE)
$$;
REVOKE ALL ON FUNCTION public.image_consent_collection_enabled(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.image_consent_collection_enabled(UUID) TO anon, authenticated, service_role;

-- Explicit administrative action, with reason and actor retained in audit log.
CREATE FUNCTION public.set_image_consent_collection(_academy_id UUID, _enabled BOOLEAN, _reason TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin_only(_academy_id) THEN
    RAISE EXCEPTION 'Acesso restrito a administrador da academia' USING ERRCODE = '42501';
  END IF;
  IF _enabled IS NULL OR length(btrim(COALESCE(_reason, ''))) < 10 THEN
    RAISE EXCEPTION 'Informe o estado e o motivo da alteração' USING ERRCODE = '22023';
  END IF;
  -- Writers use a shared transaction lock on the same academy; this update
  -- waits for in-flight writes and prevents new writes from crossing a disable.
  PERFORM pg_advisory_xact_lock(1111708487, hashtext(_academy_id::text));
  INSERT INTO public.image_consent_collection_settings(academy_id, enabled, updated_by)
  VALUES (_academy_id, _enabled, auth.uid())
  ON CONFLICT (academy_id) DO UPDATE SET enabled=EXCLUDED.enabled, updated_by=EXCLUDED.updated_by, updated_at=now();
  INSERT INTO public.image_consent_collection_audit(academy_id, enabled, actor_user_id, reason)
  VALUES (_academy_id, _enabled, auth.uid(), left(btrim(_reason), 500));
END;
$$;
REVOKE ALL ON FUNCTION public.set_image_consent_collection(UUID, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_image_consent_collection(UUID, BOOLEAN, TEXT) TO authenticated;

-- Database enforcement also covers RPCs, the Edge Function and direct service writes.
-- Revocations are events, not inserts into these guarded tables, and remain available.
CREATE FUNCTION public.guard_new_image_consent_collection()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(1111708487, hashtext(NEW.academy_id::text));
  IF NOT public.image_consent_collection_enabled(NEW.academy_id) THEN
    RAISE EXCEPTION 'Coleta de autorização de imagem desativada' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_new_image_consent_collection() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_image_consent_insert BEFORE INSERT ON public.student_image_consents
FOR EACH ROW EXECUTE FUNCTION public.guard_new_image_consent_collection();
CREATE TRIGGER guard_image_consent_invite_insert BEFORE INSERT ON public.image_consent_invites
FOR EACH ROW EXECUTE FUNCTION public.guard_new_image_consent_collection();

-- This exposes only whether a currently valid invite can collect a decision.
CREATE FUNCTION public.image_consent_invite_collection_enabled(_token TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT COALESCE((SELECT public.image_consent_collection_enabled(i.academy_id)
    FROM public.image_consent_invites i
    WHERE i.token_hash = encode(extensions.digest(convert_to(COALESCE(_token, ''), 'UTF8'), 'sha256'), 'hex')
      AND i.used_at IS NULL AND i.expires_at >= now()), FALSE)
$$;
REVOKE ALL ON FUNCTION public.image_consent_invite_collection_enabled(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.image_consent_invite_collection_enabled(TEXT) TO anon, authenticated, service_role;

-- Preserve the existing registration function with a transactional setting check.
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
  -- A public signup has no plan; admin-created registrations require a plan.
  IF _plan_id IS NULL THEN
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

-- Preserve the existing registration function with a transactional setting check.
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
  -- A public signup has no plan; admin-created registrations require a plan.
  IF _plan_id IS NULL THEN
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
