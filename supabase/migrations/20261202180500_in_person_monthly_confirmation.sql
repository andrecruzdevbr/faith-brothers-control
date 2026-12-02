-- Mensalidade presencial: uma competência por vez, vencimento do termo ou dia 15.
-- Não cria boleto Asaas, não mexe em mês já quitado e não altera pacote antecipado.

ALTER TABLE public.billings
  ADD COLUMN IF NOT EXISTS collection_channel TEXT NOT NULL DEFAULT 'asaas_boleto',
  ADD COLUMN IF NOT EXISTS received_on DATE,
  ADD COLUMN IF NOT EXISTS confirmed_by UUID,
  ADD COLUMN IF NOT EXISTS confirmation_notes TEXT;

ALTER TABLE public.billings
  DROP CONSTRAINT IF EXISTS billings_collection_channel_check;

ALTER TABLE public.billings
  ADD CONSTRAINT billings_collection_channel_check
  CHECK (collection_channel IN ('asaas_boleto', 'in_person'));

CREATE OR REPLACE FUNCTION public.refresh_in_person_overdue(_today DATE)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _count INTEGER;
BEGIN
  IF _today IS NULL THEN
    RAISE EXCEPTION 'Informe a data civil.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.billings b
  SET status = 'vencido', updated_at = now()
  WHERE b.collection_channel = 'in_person'
    AND b.asaas_payment_id IS NULL
    AND b.boleto_url IS NULL
    AND b.status IN ('pendente', 'gerado')
    AND b.due_date < _today
    AND public.is_admin_only(b.academy_id);
  GET DIAGNOSTICS _count = ROW_COUNT;
  RETURN _count;
END;
$$;

CREATE OR REPLACE FUNCTION public.activate_in_person_monthly_enrollment(
  _student_id UUID,
  _today DATE
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _student public.students%ROWTYPE;
  _term public.enrollment_commercial_terms%ROWTYPE;
  _payer UUID;
  _family UUID;
  _month DATE;
  _due_day INTEGER;
  _due DATE;
  _amount NUMERIC(10,2);
  _billing_id UUID;
  _covered BOOLEAN;
BEGIN
  IF _today IS NULL THEN
    RAISE EXCEPTION 'Informe a data civil.' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO _student FROM public.students WHERE id = _student_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aluno não encontrado' USING ERRCODE = 'P0001';
  END IF;
  IF NOT public.is_admin_only(_student.academy_id) THEN
    RAISE EXCEPTION 'Somente administrador pode abrir mensalidade presencial.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO _term
  FROM public.enrollment_commercial_terms t
  WHERE t.status = 'applied'
    AND (
      t.student_id = _student_id
      OR (
        _student.pending_family_group_id IS NOT NULL
        AND t.family_group_id = _student.pending_family_group_id
      )
    )
  ORDER BY t.created_at DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Condição comercial não encontrada.' USING ERRCODE = 'P0001';
  END IF;
  IF _term.payment_method NOT IN ('dinheiro', 'cartao_debito', 'cartao_credito')
     OR COALESCE(_term.installments, 1) > 1
     OR COALESCE(_term.duration_months, 1) <> 1
     OR COALESCE(_term.billing_mode_snapshot, '') = 'machine_dropin' THEN
    RAISE EXCEPTION 'Este contrato não é mensalidade presencial.' USING ERRCODE = 'P0001';
  END IF;

  _family := _term.family_group_id;
  _payer := COALESCE(_term.student_id, _student.id);
  IF _family IS NOT NULL THEN
    SELECT COALESCE(g.financial_responsible_student_id, _payer)
      INTO _payer
    FROM public.family_groups g
    WHERE g.id = _family;
  END IF;

  UPDATE public.students s
  SET
    status = 'ativo',
    payment_review_status = 'nao_aplicavel',
    approved_at = COALESCE(s.approved_at, now()),
    approved_by = COALESCE(s.approved_by, auth.uid()),
    updated_at = now()
  WHERE public.is_admin_only(s.academy_id)
    AND COALESCE(s.payment_review_status, '') <> 'confirmado'
    AND NOT EXISTS (
      SELECT 1
      FROM public.student_contracts c
      WHERE c.student_id = s.id
        AND c.contract_status = 'ativo'
        AND c.payment_status = 'pago'
    )
    AND (
      s.id = _payer
      OR (_family IS NOT NULL AND s.pending_family_group_id = _family)
    );

  _month := date_trunc('month', _today::timestamp)::date;
  _due_day := COALESCE(_term.due_day, 15);
  IF _due_day < 1 OR _due_day > 28 THEN
    RAISE EXCEPTION 'O dia de vencimento deve estar entre 1 e 28.' USING ERRCODE = 'P0001';
  END IF;
  _due := make_date(EXTRACT(YEAR FROM _month)::INTEGER, EXTRACT(MONTH FROM _month)::INTEGER, _due_day);
  _amount := ROUND(COALESCE(NULLIF(_term.contracted_monthly, 0), _term.contracted_total), 2);
  IF _amount IS NULL OR _amount <= 0 THEN
    RAISE EXCEPTION 'Valor da mensalidade inválido.' USING ERRCODE = 'P0001';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.student_contract_months m
    WHERE m.reference_month = _month
      AND m.status = 'pago'
      AND (
        m.student_id = _payer
        OR (
          _family IS NOT NULL
          AND m.student_id IN (
            SELECT fm.student_id FROM public.family_members fm WHERE fm.family_group_id = _family
          )
        )
      )
  ) INTO _covered;
  IF _covered THEN
    RETURN NULL;
  END IF;

  SELECT b.id INTO _billing_id
  FROM public.billings b
  WHERE b.student_id = _payer
    AND b.reference_month = _month
  LIMIT 1;
  IF _billing_id IS NOT NULL THEN
    RETURN _billing_id;
  END IF;

  INSERT INTO public.billings (
    academy_id, student_id, plan_id, reference_month, amount,
    issue_date, due_date, status, collection_channel
  ) VALUES (
    _student.academy_id,
    _payer,
    _term.plan_id,
    _month,
    _amount,
    _today,
    _due,
    CASE WHEN _due < _today THEN 'vencido' ELSE 'pendente' END,
    'in_person'
  )
  RETURNING id INTO _billing_id;

  RETURN _billing_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_in_person_monthly_payment(
  _billing_id UUID,
  _received_on DATE,
  _amount NUMERIC,
  _notes TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _billing public.billings%ROWTYPE;
BEGIN
  IF _received_on IS NULL THEN
    RAISE EXCEPTION 'Informe a data do recebimento.' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO _billing FROM public.billings WHERE id = _billing_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cobrança não encontrada.' USING ERRCODE = 'P0001';
  END IF;
  IF NOT public.is_admin_only(_billing.academy_id) THEN
    RAISE EXCEPTION 'Somente administrador pode confirmar recebimento.' USING ERRCODE = '42501';
  END IF;
  IF _billing.collection_channel IS DISTINCT FROM 'in_person'
     OR _billing.asaas_payment_id IS NOT NULL
     OR _billing.boleto_url IS NOT NULL THEN
    RAISE EXCEPTION 'Esta cobrança não é recebimento presencial.' USING ERRCODE = 'P0001';
  END IF;
  IF _billing.status = 'pago' THEN
    RETURN _billing.id;
  END IF;
  IF _billing.status = 'cancelado' THEN
    RAISE EXCEPTION 'Cobrança cancelada não pode ser confirmada.' USING ERRCODE = 'P0001';
  END IF;
  IF _amount IS NULL OR ROUND(_amount, 2) <> ROUND(_billing.amount, 2) THEN
    RAISE EXCEPTION 'O valor recebido deve ser o valor da competência.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.billings
  SET
    status = 'pago',
    paid_at = now(),
    received_on = _received_on,
    confirmed_by = auth.uid(),
    confirmation_notes = NULLIF(left(btrim(COALESCE(_notes, '')), 500), ''),
    updated_at = now()
  WHERE id = _billing.id
    AND status <> 'pago';

  RETURN _billing.id;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_in_person_overdue(DATE) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.activate_in_person_monthly_enrollment(UUID, DATE) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.confirm_in_person_monthly_payment(UUID, DATE, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.refresh_in_person_overdue(DATE) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.activate_in_person_monthly_enrollment(UUID, DATE) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_in_person_monthly_payment(UUID, DATE, NUMERIC, TEXT) TO authenticated, service_role;
