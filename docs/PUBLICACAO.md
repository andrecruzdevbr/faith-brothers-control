# Preparação de publicação

Este procedimento prepara a publicação. Ele não autoriza executá-la.
Produção continua em `wojqjxtaqjasnfhbotxi` e https://faith-brothers-control.vercel.app.
Homologação, quando autenticada, é somente `apbksfaztfkxshxffpik`.

## Antes de qualquer escrita

1. Confirmar o projeto Supabase pelo ref, não pelo nome exibido sozinho.
2. Confirmar Asaas sandbox, WhatsApp desligado ou isolado e crons sem efeito real.
3. Não usar aluno real, não gerar cobrança real e não enviar mensagem real.

## Backup

1. Gerar backup do banco de produção pelo painel do projeto `wojqjxtaqjasnfhbotxi`.
2. Registrar data, tamanho e local do arquivo.
3. Restaurar o backup em um projeto vazio de teste, ou conferir a listagem das tabelas, antes de migrar produção.
4. Não seguir se o backup não puder ser aberto.

## Ordem, somente depois da autorização de publicação

Homologação `apbksfaztfkxshxffpik` já recebeu e tem no histórico, nesta ordem:

- `20261202180000_admin_enrollment_image_consent.sql`
- `20261202180100_apply_admin_commercial_approval.sql`
- `20261202180200_family_negotiated_total.sql`
- `20261202180300_restrict_image_consent_status.sql`
- `20261202180400_confirm_custom_contract_without_plan.sql`
- `20261202180500_in_person_monthly_confirmation.sql`
- `20261202180600_cast_in_person_billing_status.sql`
- `20261202180700_image_consent_recorded_seq.sql`

`20261202180600` corrige a inserção da mensalidade presencial: o `CASE` era `text` e a coluna `billings.status` é o enum `billing_status`. O corpo foi executado em homologação depois que o teste integrado mostrou a falha, e a versão foi registrada no histórico. `20261202180700` acrescenta `recorded_seq` e faz a manifestação vigente seguir essa sequência. Nenhuma dessas migrações foi aplicada em produção.

Produção `wojqjxtaqjasnfhbotxi` não recebeu nenhuma delas.

1. No projeto de produção, aplicar somente as migrações que ainda não constam de `supabase_migrations.schema_migrations`, nesta ordem:
   - `20261202180000_admin_enrollment_image_consent.sql`
   - `20261202180100_apply_admin_commercial_approval.sql`
   - `20261202180200_family_negotiated_total.sql`
   - `20261202180300_restrict_image_consent_status.sql`
   - `20261202180400_confirm_custom_contract_without_plan.sql`
   - `20261202180500_in_person_monthly_confirmation.sql`
   - `20261202180600_cast_in_person_billing_status.sql`
   - `20261202180700_image_consent_recorded_seq.sql`
2. Não reexecutar o histórico anterior com `supabase db push` cego. O arquivo `20260729210000_clear_debora_old_asaas_customer_id.sql` foi ajustado depois de já ter rodado em produção e em homologação: em banco vazio ele apenas registra aviso. Se a comparação de checksum apontar esse arquivo, registrar o novo checksum com `migration repair` sem reexecutá-lo.
3. Publicar `register-student`, `generate-monthly-billings` e `image-consent` no mesmo projeto em que as migrações foram aplicadas. Não republicar `send-whatsapp` nem `process-whatsapp-queue`.
4. Publicar o frontend somente quando as variáveis públicas apontarem para esse projeto.
5. Smoke test com usuário fictício: login, cadastro pendente, aprovação comercial e consulta financeira. Não marcar pagamento como confirmado e não gerar cobrança real nesse teste.

`20261202180300` restringe `image_consent_display_status` e já está registrada em homologação. Reexecutar o arquivo só substitui a função. Produção não recebeu essa alteração. `20261202180600` só substitui a função de abertura da mensalidade presencial. `20261202180700` acrescenta `recorded_seq` e faz a manifestação vigente seguir essa sequência, sem apagar autorizações já gravadas. As três precisam entrar nessa ordem.

## Restauração

1. Restaurar o backup em um projeto Supabase vazio, nunca por cima de `wojqjxtaqjasnfhbotxi`.
2. Conferir a listagem de alunos, contratos, pagamentos e autorizações de imagem antes de qualquer outra escrita.
3. Se a publicação já tiver ocorrido e precisar voltar, usar o rollback abaixo. Ele não apaga meses quitados.

## Monitoramento

Depois da publicação, acompanhar o deployment, o login de um usuário fictício e a ausência de cobrança ou mensagem nova. Interromper ao primeiro sinal da lista abaixo. Não há cron novo nesta versão: os workflows existentes continuam recusando o projeto de homologação.

## Interromper se

- O ref do projeto não for o esperado.
- O backup não estiver verificável.
- Uma cobrança ou mensagem sair para destinatário real.
- Um contrato já formalizado mudar de valor.
- A aprovação criar contrato ou cobrança duplicados.

## Rollback sem apagar dados

1. Reverter o frontend para o deployment anterior.
2. Manter tabelas, colunas, contratos, pagamentos e o histórico de autorizações.
3. Não executar `DROP` de colunas, termos, consentimentos ou cobranças.
4. Se uma função nova precisar sair de uso, publicar novamente a função anterior. Os registros gravados permanecem.
5. Contratos e autorizações criados durante a janela não são apagados no rollback.
