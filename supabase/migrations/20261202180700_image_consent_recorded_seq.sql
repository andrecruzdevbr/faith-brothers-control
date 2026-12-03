-- Manifestations created in one transaction share created_at.
-- recorded_seq is the precedence: backfill follows created_at and physical
-- insert position, and every later insert receives the next sequence value.

CREATE SEQUENCE IF NOT EXISTS public.student_image_consents_recorded_seq AS bigint;
CREATE SEQUENCE IF NOT EXISTS public.image_consent_events_recorded_seq AS bigint;

ALTER TABLE public.student_image_consents
  ADD COLUMN IF NOT EXISTS recorded_seq bigint;
ALTER TABLE public.image_consent_events
  ADD COLUMN IF NOT EXISTS recorded_seq bigint;

ALTER TABLE public.student_image_consents DISABLE TRIGGER student_image_consents_no_update;
ALTER TABLE public.image_consent_events DISABLE TRIGGER image_consent_events_no_update;

WITH ranked AS (
  SELECT id, row_number() OVER (ORDER BY created_at, ctid) AS n
  FROM public.student_image_consents
)
UPDATE public.student_image_consents AS consent
SET recorded_seq = ranked.n
FROM ranked
WHERE consent.id = ranked.id
  AND consent.recorded_seq IS NULL;

WITH ranked AS (
  SELECT id, row_number() OVER (ORDER BY created_at, ctid) AS n
  FROM public.image_consent_events
)
UPDATE public.image_consent_events AS event
SET recorded_seq = ranked.n
FROM ranked
WHERE event.id = ranked.id
  AND event.recorded_seq IS NULL;

ALTER TABLE public.student_image_consents ENABLE TRIGGER student_image_consents_no_update;
ALTER TABLE public.image_consent_events ENABLE TRIGGER image_consent_events_no_update;

SELECT setval(
  'public.student_image_consents_recorded_seq',
  GREATEST(COALESCE((SELECT MAX(recorded_seq) FROM public.student_image_consents), 1), 1),
  true
);
SELECT setval(
  'public.image_consent_events_recorded_seq',
  GREATEST(COALESCE((SELECT MAX(recorded_seq) FROM public.image_consent_events), 1), 1),
  true
);

ALTER TABLE public.student_image_consents
  ALTER COLUMN recorded_seq SET DEFAULT nextval('public.student_image_consents_recorded_seq'),
  ALTER COLUMN recorded_seq SET NOT NULL;
ALTER TABLE public.image_consent_events
  ALTER COLUMN recorded_seq SET DEFAULT nextval('public.image_consent_events_recorded_seq'),
  ALTER COLUMN recorded_seq SET NOT NULL;

CREATE INDEX IF NOT EXISTS student_image_consents_student_seq_idx
  ON public.student_image_consents (student_id, recorded_seq DESC);
CREATE INDEX IF NOT EXISTS image_consent_events_student_seq_idx
  ON public.image_consent_events (student_id, recorded_seq DESC);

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
     AND (_owner IS NULL OR _owner IS DISTINCT FROM auth.uid()) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO _consent
  FROM public.student_image_consents
  WHERE student_id = _student_id
  ORDER BY recorded_seq DESC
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

CREATE OR REPLACE FUNCTION public.revoke_image_consent(
  _student_id UUID,
  _requester_name TEXT DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _student public.students%ROWTYPE;
  _consent_id UUID;
  _event_id UUID;
  _admin BOOLEAN;
BEGIN
  SELECT * INTO _student FROM public.students WHERE id = _student_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aluno não encontrado' USING ERRCODE = 'P0001';
  END IF;
  _admin := public.is_admin_only(_student.academy_id);
  IF NOT _admin AND (_student.profile_user_id IS NULL OR auth.uid() IS DISTINCT FROM _student.profile_user_id) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;
  IF auth.uid() = _student.profile_user_id
     AND _student.birth_date IS NOT NULL
     AND EXTRACT(YEAR FROM age(CURRENT_DATE, _student.birth_date))::INTEGER < 18 THEN
    RAISE EXCEPTION 'O menor não substitui a manifestação do responsável legal.' USING ERRCODE = 'P0001';
  END IF;

  SELECT id INTO _consent_id
  FROM public.student_image_consents
  WHERE student_id = _student_id
  ORDER BY recorded_seq DESC
  LIMIT 1;
  IF _consent_id IS NULL THEN
    RAISE EXCEPTION 'Não há autorização para revogar.' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.image_consent_events (
    academy_id, student_id, consent_id, event_type, actor_name, actor_user_id, notes
  ) VALUES (
    _student.academy_id, _student_id, _consent_id, 'revogacao',
    COALESCE(NULLIF(left(btrim(COALESCE(_requester_name, '')), 120), ''), _student.full_name),
    auth.uid(),
    CASE WHEN _admin THEN 'Revogação atendida pela administração' ELSE 'Revogação pelo titular' END
  )
  RETURNING id INTO _event_id;
  RETURN _event_id;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_image_consent(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_image_consent(UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.validate_image_consent_identity(_student_id UUID, _notes TEXT DEFAULT NULL)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _academy UUID;
  _consent_id UUID;
  _event_id UUID;
BEGIN
  SELECT academy_id INTO _academy FROM public.students WHERE id = _student_id;
  IF _academy IS NULL THEN
    RAISE EXCEPTION 'Aluno não encontrado' USING ERRCODE = 'P0001';
  END IF;
  IF NOT public.is_admin_only(_academy) THEN
    RAISE EXCEPTION 'Somente administrador pode validar a identidade.' USING ERRCODE = '42501';
  END IF;
  SELECT id INTO _consent_id
  FROM public.student_image_consents
  WHERE student_id = _student_id
  ORDER BY recorded_seq DESC
  LIMIT 1;
  IF _consent_id IS NULL THEN
    RAISE EXCEPTION 'Não há manifestação para validar.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.image_consent_events (
    academy_id, student_id, consent_id, event_type, actor_user_id, notes
  ) VALUES (
    _academy, _student_id, _consent_id, 'validacao_identidade', auth.uid(), NULLIF(left(btrim(COALESCE(_notes, '')), 300), '')
  )
  RETURNING id INTO _event_id;
  RETURN _event_id;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_image_consent_identity(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_image_consent_identity(UUID, TEXT) TO authenticated;
