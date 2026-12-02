-- Commercial terms defined by admins and auditable image-consent history.
-- Does not rewrite official plan prices or existing contracts.

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS contracted_total_amount NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS contracted_monthly_amount NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS commercial_defined_by UUID,
  ADD COLUMN IF NOT EXISTS commercial_defined_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.enrollment_commercial_terms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  academy_id UUID NOT NULL REFERENCES public.academies(id),
  student_id UUID NOT NULL REFERENCES public.students(id),
  family_group_id UUID,
  mode TEXT NOT NULL CHECK (mode IN ('official', 'custom')),
  plan_id UUID REFERENCES public.plans(id),
  plan_name_snapshot TEXT NOT NULL,
  audience_snapshot TEXT,
  category_snapshot TEXT,
  weekly_frequency INTEGER,
  duration_months INTEGER,
  billing_mode_snapshot TEXT,
  catalog_total_snapshot NUMERIC(12,2) NOT NULL,
  catalog_monthly_snapshot NUMERIC(12,2),
  contracted_total NUMERIC(12,2) NOT NULL,
  contracted_monthly NUMERIC(12,2),
  payment_method TEXT NOT NULL,
  installments INTEGER,
  starts_on DATE,
  due_day INTEGER,
  notes TEXT,
  defined_by UUID NOT NULL,
  defined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('draft', 'applied', 'superseded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS enrollment_commercial_terms_student_idx
  ON public.enrollment_commercial_terms (student_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.image_consent_terms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version TEXT NOT NULL,
  term_type TEXT NOT NULL CHECK (term_type IN ('adulto', 'menor')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  legal_review_status TEXT NOT NULL DEFAULT 'minuta_pendente_revisao_juridica',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (version, term_type)
);

CREATE TABLE IF NOT EXISTS public.student_image_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  academy_id UUID NOT NULL REFERENCES public.academies(id),
  student_id UUID NOT NULL REFERENCES public.students(id),
  term_id UUID REFERENCES public.image_consent_terms(id),
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('aluno', 'responsavel')),
  relationship TEXT,
  actor_document TEXT,
  actor_contact TEXT,
  decision TEXT NOT NULL CHECK (decision IN ('autorizado', 'nao_autorizado')),
  read_confirmed BOOLEAN NOT NULL,
  term_version TEXT NOT NULL,
  term_text TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('pendente_validacao', 'autenticado', 'validado_admin')),
  origin TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS student_image_consents_student_idx
  ON public.student_image_consents (student_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.image_consent_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  academy_id UUID NOT NULL,
  student_id UUID NOT NULL REFERENCES public.students(id),
  consent_id UUID REFERENCES public.student_image_consents(id),
  event_type TEXT NOT NULL CHECK (event_type IN ('manifestacao', 'revogacao', 'validacao_identidade', 'solicitacao')),
  actor_name TEXT,
  actor_user_id UUID,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.image_consent_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  academy_id UUID NOT NULL,
  student_id UUID NOT NULL REFERENCES public.students(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.image_consent_terms (version, term_type, title, body, content_hash, legal_review_status)
VALUES
(
  '2026-12-02-minuta-1',
  'adulto',
  'TERMO DE AUTORIZAÇÃO DE USO DE IMAGEM — FAITH BROTHERS',
  $adult$Declaro que fui informado sobre a possibilidade de registro de fotografias e vídeos durante aulas, treinamentos, graduações, competições e eventos relacionados à academia Faith Brothers.

Caso manifeste minha autorização, permito a utilização da minha imagem para divulgação institucional das atividades da academia em seu site, redes sociais oficiais e materiais institucionais, respeitando minha honra, dignidade, privacidade e integridade.

A autorização não permite a utilização da minha imagem para finalidades diferentes das informadas, situações constrangedoras, discriminatórias ou que possam prejudicar minha reputação.

Estou ciente de que esta autorização é facultativa e de que sua recusa não impede minha inscrição ou participação nas atividades da academia.

Poderei revogar minha autorização a qualquer momento, gratuitamente, mediante solicitação à administração da academia, que deverá interromper novos usos e tratar os conteúdos anteriormente publicados conforme a legislação aplicável.

Minha decisão será registrada eletronicamente, juntamente com a data, a versão do termo e as informações necessárias à comprovação da manifestação de vontade.$adult$,
  'pending',
  'minuta_pendente_revisao_juridica'
),
(
  '2026-12-02-minuta-1',
  'menor',
  'TERMO DE AUTORIZAÇÃO DE USO DE IMAGEM DE MENOR DE IDADE — FAITH BROTHERS',
  $minor$Na qualidade de pai, mãe ou responsável legal pelo aluno menor de idade identificado neste cadastro, declaro que fui informado sobre a possibilidade de registro de fotografias e vídeos durante aulas, treinamentos, graduações, competições e eventos relacionados à academia Faith Brothers.

Caso manifeste minha autorização, permito a utilização da imagem do menor para divulgação institucional das atividades da academia em seu site, redes sociais oficiais e materiais institucionais.

A utilização deverá respeitar o melhor interesse do menor, sua dignidade, privacidade, segurança e integridade, observando a legislação brasileira aplicável.

Não será permitida a utilização da imagem em situações constrangedoras, discriminatórias, inadequadas ou que possam colocar sua segurança em risco.

Estou ciente de que esta autorização é facultativa e de que sua recusa não impede a inscrição ou participação do menor nas atividades da academia.

Poderei revogar esta autorização a qualquer momento, gratuitamente, mediante solicitação à administração da academia.

Declaro que possuo autoridade legal para manifestar esta decisão em relação ao menor identificado neste cadastro.

Minha decisão será registrada eletronicamente, juntamente com as informações necessárias à sua comprovação.$minor$,
  'pending',
  'minuta_pendente_revisao_juridica'
)
ON CONFLICT (version, term_type) DO NOTHING;

UPDATE public.image_consent_terms
SET content_hash = encode(extensions.digest(convert_to(body, 'UTF8'), 'sha256'), 'hex')
WHERE version = '2026-12-02-minuta-1';

CREATE OR REPLACE FUNCTION public.record_image_consent_internal(
  _student_id UUID,
  _decision TEXT,
  _read_confirmed BOOLEAN,
  _actor_name TEXT,
  _actor_role TEXT,
  _relationship TEXT,
  _document TEXT,
  _contact TEXT,
  _legal_authority BOOLEAN,
  _term_version TEXT,
  _origin TEXT,
  _invite_id UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _student public.students%ROWTYPE;
  _age INTEGER;
  _minor BOOLEAN;
  _term public.image_consent_terms%ROWTYPE;
  _hash TEXT;
  _verification TEXT := 'pendente_validacao';
  _consent_id UUID;
  _actor TEXT;
BEGIN
  SELECT * INTO _student FROM public.students WHERE id = _student_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aluno não encontrado' USING ERRCODE = 'P0001';
  END IF;
  IF _student.birth_date IS NULL THEN
    RAISE EXCEPTION 'Data de nascimento obrigatória para registrar a autorização de imagem' USING ERRCODE = 'P0001';
  END IF;
  IF COALESCE(_read_confirmed, FALSE) IS NOT TRUE THEN
    RAISE EXCEPTION 'Confirme a leitura do Termo de Autorização de Uso de Imagem.' USING ERRCODE = 'P0001';
  END IF;
  IF _decision NOT IN ('autorizado', 'nao_autorizado') THEN
    RAISE EXCEPTION 'Registre se autoriza ou não autoriza o uso de imagem.' USING ERRCODE = 'P0001';
  END IF;

  _age := EXTRACT(YEAR FROM age(CURRENT_DATE, _student.birth_date))::INTEGER;
  _minor := _age < 18;
  _actor := NULLIF(left(btrim(COALESCE(_actor_name, '')), 120), '');

  IF _minor THEN
    IF _actor_role IS DISTINCT FROM 'responsavel' OR COALESCE(_legal_authority, FALSE) IS NOT TRUE THEN
      RAISE EXCEPTION 'A decisão de menor de idade deve ser do responsável legal.' USING ERRCODE = 'P0001';
    END IF;
    IF _actor IS NULL OR length(_actor) < 3 THEN
      RAISE EXCEPTION 'Informe o nome de quem manifesta a decisão.' USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(btrim(COALESCE(_relationship, '')), '') IS NULL THEN
      RAISE EXCEPTION 'Informe o vínculo com o menor.' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    IF _actor_role IS DISTINCT FROM 'aluno' THEN
      RAISE EXCEPTION 'O aluno adulto registra a própria decisão.' USING ERRCODE = 'P0001';
    END IF;
    _actor := COALESCE(_actor, left(_student.full_name, 120));
  END IF;

  SELECT * INTO _term
  FROM public.image_consent_terms
  WHERE version = _term_version
    AND term_type = CASE WHEN _minor THEN 'menor' ELSE 'adulto' END;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Versão do termo de imagem inválida.' USING ERRCODE = 'P0001';
  END IF;

  _hash := encode(extensions.digest(convert_to(_term.body, 'UTF8'), 'sha256'), 'hex');
  IF _origin = 'area_aluno' AND NOT _minor AND auth.uid() IS NOT NULL AND auth.uid() = _student.profile_user_id THEN
    _verification := 'autenticado';
  END IF;

  INSERT INTO public.student_image_consents (
    academy_id, student_id, term_id, actor_name, actor_role, relationship,
    actor_document, actor_contact, decision, read_confirmed, term_version,
    term_text, content_hash, verification_status, origin
  ) VALUES (
    _student.academy_id, _student.id, _term.id, _actor, _actor_role,
    NULLIF(left(btrim(COALESCE(_relationship, '')), 40), ''),
    NULLIF(regexp_replace(COALESCE(_document, ''), '[^0-9]', '', 'g'), ''),
    NULLIF(left(btrim(COALESCE(_contact, '')), 40), ''),
    _decision, TRUE, _term.version, _term.body, _hash, _verification,
    COALESCE(NULLIF(_origin, ''), 'inscricao_publica')
  )
  RETURNING id INTO _consent_id;

  INSERT INTO public.image_consent_events (
    academy_id, student_id, consent_id, event_type, actor_name, actor_user_id
  ) VALUES (
    _student.academy_id, _student.id, _consent_id, 'manifestacao', _actor, auth.uid()
  );

  IF _invite_id IS NOT NULL THEN
    UPDATE public.image_consent_invites
    SET used_at = now()
    WHERE id = _invite_id AND used_at IS NULL;
  END IF;

  RETURN _consent_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_image_consent_internal(UUID, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_own_image_consent(
  _decision TEXT,
  _read_confirmed BOOLEAN,
  _term_version TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _student_id UUID;
  _birth DATE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Não autenticado' USING ERRCODE = 'P0001';
  END IF;
  SELECT id, birth_date INTO _student_id, _birth
  FROM public.students WHERE profile_user_id = auth.uid() LIMIT 1;
  IF _student_id IS NULL THEN
    RAISE EXCEPTION 'Aluno não encontrado' USING ERRCODE = 'P0001';
  END IF;
  IF _birth IS NOT NULL AND EXTRACT(YEAR FROM age(CURRENT_DATE, _birth))::INTEGER < 18 THEN
    RAISE EXCEPTION 'O menor não substitui a manifestação do responsável legal.' USING ERRCODE = 'P0001';
  END IF;
  RETURN public.record_image_consent_internal(
    _student_id, _decision, _read_confirmed, NULL, 'aluno', NULL, NULL, NULL, FALSE,
    _term_version, 'area_aluno', NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_own_image_consent(TEXT, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_own_image_consent(TEXT, BOOLEAN, TEXT) TO authenticated;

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
  IF auth.uid() IS DISTINCT FROM _student.profile_user_id AND NOT _admin THEN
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
  ORDER BY created_at DESC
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
  ORDER BY created_at DESC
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

CREATE OR REPLACE FUNCTION public.create_image_consent_invite(_student_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _academy UUID;
  _token TEXT;
  _hash TEXT;
BEGIN
  SELECT academy_id INTO _academy FROM public.students WHERE id = _student_id;
  IF _academy IS NULL THEN
    RAISE EXCEPTION 'Aluno não encontrado' USING ERRCODE = 'P0001';
  END IF;
  IF NOT public.is_admin_only(_academy) THEN
    RAISE EXCEPTION 'Somente administrador pode solicitar nova manifestação.' USING ERRCODE = '42501';
  END IF;
  _token := encode(extensions.gen_random_bytes(32), 'hex');
  _hash := encode(extensions.digest(convert_to(_token, 'UTF8'), 'sha256'), 'hex');
  INSERT INTO public.image_consent_invites (academy_id, student_id, token_hash, expires_at, created_by)
  VALUES (_academy, _student_id, _hash, now() + interval '7 days', auth.uid());
  INSERT INTO public.image_consent_events (academy_id, student_id, event_type, actor_user_id, notes)
  VALUES (_academy, _student_id, 'solicitacao', auth.uid(), 'Link individual com validade de 7 dias');
  RETURN _token;
END;
$$;

REVOKE ALL ON FUNCTION public.create_image_consent_invite(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_image_consent_invite(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.consume_image_consent_invite(
  _token TEXT,
  _decision TEXT,
  _read_confirmed BOOLEAN,
  _actor_name TEXT,
  _actor_role TEXT,
  _relationship TEXT,
  _document TEXT,
  _contact TEXT,
  _legal_authority BOOLEAN,
  _term_version TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _invite public.image_consent_invites%ROWTYPE;
  _hash TEXT;
  _consent_id UUID;
BEGIN
  _hash := encode(extensions.digest(convert_to(COALESCE(_token, ''), 'UTF8'), 'sha256'), 'hex');
  SELECT * INTO _invite
  FROM public.image_consent_invites
  WHERE token_hash = _hash
  FOR UPDATE;
  IF NOT FOUND OR _invite.used_at IS NOT NULL OR _invite.expires_at < now() THEN
    RAISE EXCEPTION 'Link de autorização inválido ou expirado.' USING ERRCODE = 'P0001';
  END IF;
  _consent_id := public.record_image_consent_internal(
    _invite.student_id, _decision, _read_confirmed, _actor_name, _actor_role,
    _relationship, _document, _contact, _legal_authority, _term_version,
    'link_responsavel', _invite.id
  );
  UPDATE public.image_consent_invites
  SET used_at = now()
  WHERE id = _invite.id;
  RETURN _consent_id;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_image_consent_invite(TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_image_consent_invite(TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.image_consent_display_status(_student_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _consent public.student_image_consents%ROWTYPE;
  _birth DATE;
  _age INTEGER;
  _validated BOOLEAN;
BEGIN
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
  SELECT birth_date INTO _birth FROM public.students WHERE id = _student_id;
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

CREATE OR REPLACE FUNCTION public.image_consent_summary(_academy_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _row RECORD;
  _status TEXT;
  _age INTEGER;
  _total INTEGER := 0;
  _autorizado INTEGER := 0;
  _sem INTEGER := 0;
  _revogado INTEGER := 0;
  _pendente INTEGER := 0;
  _menores INTEGER := 0;
  _menores_sem INTEGER := 0;
BEGIN
  IF NOT public.is_admin_only(_academy_id) AND NOT EXISTS (
    SELECT 1 FROM public.profiles p
    JOIN public.user_roles ur ON ur.user_id = p.user_id
    WHERE p.user_id = auth.uid() AND p.academy_id = _academy_id AND ur.role IN ('admin', 'professor')
  ) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE = '42501';
  END IF;

  FOR _row IN
    SELECT id, birth_date FROM public.students WHERE academy_id = _academy_id
  LOOP
    _total := _total + 1;
    _status := public.image_consent_display_status(_row.id);
    _age := CASE
      WHEN _row.birth_date IS NULL THEN NULL
      ELSE EXTRACT(YEAR FROM age(CURRENT_DATE, _row.birth_date))::INTEGER
    END;
    IF _age IS NOT NULL AND _age < 18 THEN
      _menores := _menores + 1;
      IF _status IS DISTINCT FROM 'AUTORIZADO' THEN
        _menores_sem := _menores_sem + 1;
      END IF;
    END IF;
    IF _status = 'AUTORIZADO' THEN _autorizado := _autorizado + 1; END IF;
    IF _status IN ('NÃO AUTORIZADO', 'SEM REGISTRO DE AUTORIZAÇÃO') THEN _sem := _sem + 1; END IF;
    IF _status = 'REVOGADO' THEN _revogado := _revogado + 1; END IF;
    IF _status = 'PENDENTE DE VALIDAÇÃO' THEN _pendente := _pendente + 1; END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'total', _total,
    'autorizado', _autorizado,
    'sem_autorizacao', _sem,
    'revogado', _revogado,
    'pendente', _pendente,
    'menores', _menores,
    'menores_sem_autorizacao_comprovada', _menores_sem
  );
END;
$$;

REVOKE ALL ON FUNCTION public.image_consent_summary(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.image_consent_summary(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.prevent_image_consent_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Histórico de autorização de imagem é imutável' USING ERRCODE = 'P0001';
END;
$$;

DROP TRIGGER IF EXISTS student_image_consents_no_update ON public.student_image_consents;
CREATE TRIGGER student_image_consents_no_update
  BEFORE UPDATE OR DELETE ON public.student_image_consents
  FOR EACH ROW EXECUTE FUNCTION public.prevent_image_consent_mutation();

DROP TRIGGER IF EXISTS image_consent_events_no_update ON public.image_consent_events;
CREATE TRIGGER image_consent_events_no_update
  BEFORE UPDATE OR DELETE ON public.image_consent_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_image_consent_mutation();

ALTER TABLE public.student_image_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.image_consent_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.image_consent_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.image_consent_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enrollment_commercial_terms ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS image_consent_student_read ON public.student_image_consents;
CREATE POLICY image_consent_student_read ON public.student_image_consents
FOR SELECT TO authenticated
USING (
  public.is_admin_of_academy(academy_id)
  OR EXISTS (
    SELECT 1 FROM public.students s
    WHERE s.id = student_id AND s.profile_user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS image_consent_events_read ON public.image_consent_events;
CREATE POLICY image_consent_events_read ON public.image_consent_events
FOR SELECT TO authenticated
USING (
  public.is_admin_of_academy(academy_id)
  OR EXISTS (
    SELECT 1 FROM public.students s
    WHERE s.id = student_id AND s.profile_user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS image_terms_read ON public.image_consent_terms;
CREATE POLICY image_terms_read ON public.image_consent_terms
FOR SELECT TO authenticated
USING (true);

DROP POLICY IF EXISTS commercial_terms_admin_read ON public.enrollment_commercial_terms;
CREATE POLICY commercial_terms_admin_read ON public.enrollment_commercial_terms
FOR SELECT TO authenticated
USING (
  public.is_admin_of_academy(academy_id)
  OR EXISTS (
    SELECT 1 FROM public.students s
    WHERE s.id = student_id AND s.profile_user_id = auth.uid()
  )
);

REVOKE INSERT, UPDATE, DELETE ON public.student_image_consents FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.image_consent_events FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.image_consent_terms FROM anon, authenticated;
REVOKE ALL ON public.image_consent_invites FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.enrollment_commercial_terms FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.protect_student_commercial_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.plan_id IS DISTINCT FROM OLD.plan_id
     OR NEW.contracted_total_amount IS DISTINCT FROM OLD.contracted_total_amount
     OR NEW.contracted_monthly_amount IS DISTINCT FROM OLD.contracted_monthly_amount
     OR NEW.requested_payment_method IS DISTINCT FROM OLD.requested_payment_method
     OR NEW.requested_installments IS DISTINCT FROM OLD.requested_installments
  THEN
    IF auth.uid() IS NOT NULL AND NOT public.is_admin_only(NEW.academy_id) THEN
      RAISE EXCEPTION 'Somente administrador pode alterar condições comerciais.' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS students_protect_commercial_columns ON public.students;
CREATE TRIGGER students_protect_commercial_columns
  BEFORE UPDATE ON public.students
  FOR EACH ROW EXECUTE FUNCTION public.protect_student_commercial_columns();
