-- Complementary to 20261202180000, already applied in homologation.
-- image_consent_display_status is SECURITY DEFINER and was executable by any
-- authenticated user. Restrict it to the same audience that can read the row.

CREATE OR REPLACE FUNCTION public.image_consent_display_status(_student_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _consent public.student_image_consents%ROWTYPE;
  _academy UUID;
  _owner UUID;
  _birth DATE;
  _age INTEGER;
  _validated BOOLEAN;
BEGIN
  SELECT academy_id, profile_user_id, birth_date
    INTO _academy, _owner, _birth
  FROM public.students
  WHERE id = _student_id;

  IF _academy IS NULL THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;

  IF COALESCE(auth.role(), '') IS DISTINCT FROM 'service_role'
     AND NOT public.is_admin_of_academy(_academy)
     AND _owner IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO _consent
  FROM public.student_image_consents
  WHERE student_id = _student_id
  ORDER BY created_at DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RETURN 'SEM REGISTRO DE AUTORIZAÇÃO';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.image_consent_events e
    WHERE e.consent_id = _consent.id AND e.event_type = 'revogacao'
  ) THEN
    RETURN 'REVOGADO';
  END IF;
  IF _birth IS NOT NULL THEN
    _age := EXTRACT(YEAR FROM age(CURRENT_DATE, _birth))::INTEGER;
    IF _age >= 18 AND _consent.actor_role = 'responsavel' THEN
      RETURN 'PENDENTE DE VALIDAÇÃO';
    END IF;
  END IF;
  _validated := _consent.verification_status IN ('autenticado', 'validado_admin')
    OR EXISTS (
      SELECT 1 FROM public.image_consent_events e
      WHERE e.consent_id = _consent.id AND e.event_type = 'validacao_identidade'
    );
  IF NOT _validated THEN
    RETURN 'PENDENTE DE VALIDAÇÃO';
  END IF;
  IF _consent.decision = 'autorizado' THEN
    RETURN 'AUTORIZADO';
  END IF;
  RETURN 'NÃO AUTORIZADO';
END;
$$;

REVOKE ALL ON FUNCTION public.image_consent_display_status(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.image_consent_display_status(UUID) TO authenticated, service_role;
