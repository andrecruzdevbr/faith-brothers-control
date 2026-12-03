# Preparação de publicação

Este documento registra o procedimento e a publicação executada em 2026-12-03.
Produção `wojqjxtaqjasnfhbotxi` (https://faith-brothers-control.vercel.app) foi publicada no commit `0a05a05` (PR #14).
Homologação verificada e com chaves modernas ativas é somente `apbksfaztfkxshxffpik`.

## Antes de qualquer escrita

1. Confirmar o projeto Supabase pelo ref (`wojqjxtaqjasnfhbotxi`), nunca pelo nome exibido sozinho.
2. Confirmar Asaas, WhatsApp e crons conforme política do ambiente de produção.
3. Não usar dados fictícios de homologação em produção.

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
- `20261203100000_image_consent_collection_control.sql`

Produção `wojqjxtaqjasnfhbotxi` recebeu as nove em 2026-12-03 (histórico: 54 -> 63).

1. No projeto de produção, aplicar somente as migrações que ainda não constam de `supabase_migrations.schema_migrations`, nesta ordem:
   - `20261202180000_admin_enrollment_image_consent.sql`
   - `20261202180100_apply_admin_commercial_approval.sql`
   - `20261202180200_family_negotiated_total.sql`
   - `20261202180300_restrict_image_consent_status.sql`
   - `20261202180400_confirm_custom_contract_without_plan.sql`
   - `20261202180500_in_person_monthly_confirmation.sql`
   - `20261202180600_cast_in_person_billing_status.sql`
   - `20261202180700_image_consent_recorded_seq.sql`
   - `20261203100000_image_consent_collection_control.sql` (garante coleta de imagem desligada por padrão em produção até ativação explícita via `set_image_consent_collection` após revisão jurídica)
2. Não reexecutar o histórico anterior com `supabase db push` cego. O arquivo `20260729210000_clear_debora_old_asaas_customer_id.sql` foi ajustado depois de já ter rodado em produção e em homologação: em banco vazio ele apenas registra aviso. Se a comparação de checksum apontar esse arquivo, registrar o novo checksum com `migration repair` sem reexecutá-lo.
3. **Compatibilidade de chaves e Edge Functions na transição**:
   - Os helpers compartilhados `supabase/functions/_shared/api-keys.ts` e `supabase/functions/_shared/supabase.ts` suportam tanto as chaves modernas (`SUPABASE_PUBLISHABLE_KEYS` / `SUPABASE_SECRET_KEYS`, `VITE_SUPABASE_PUBLISHABLE_KEY`) quanto o fallback legado (`SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_ANON_KEY`) enquanto houver migração gradual.
   - Publicar `register-student`, `generate-monthly-billings` e `image-consent` no mesmo projeto em que as migrações foram aplicadas (e demais Edge Functions somente se incluir o pacote compartilhado atualizado). Não alterar `WHATSAPP_SEND_ENABLED` sem autorização expressa.
   - Se decidir migrar as chaves de produção (`wojqjxtaqjasnfhbotxi`) no futuro, executar primeiro uma ordem específica e autorizada (criar `publishable`/`secret`, configurar `SUPABASE_PUBLISHABLE_KEYS`, `SUPABASE_SECRET_KEYS` e `VITE_SUPABASE_PUBLISHABLE_KEY` na Vercel Production, republicar Edge Functions e frontend, validar, migrar para assinatura JWT assimétrica ES256 e só então desativar chaves legadas e revogar JWT secret legado). Não desativar chaves legadas de produção antes dessa migração explícita.
4. Publicar o frontend de produção somente quando as variáveis públicas de `Production` na Vercel apontarem exclusivamente para `wojqjxtaqjasnfhbotxi`.
5. Smoke test controlado após publicação: login administrativo, consulta de aluno, aprovação e consulta financeira sem gerar cobrança ou disparo real indevido.

## Restauração

1. Restaurar o backup em um projeto Supabase vazio, nunca por cima de `wojqjxtaqjasnfhbotxi`.
2. Conferir a listagem de alunos, contratos, pagamentos e autorizações de imagem antes de qualquer outra escrita.
3. Se a publicação já tiver ocorrido e precisar voltar, usar o rollback abaixo. Ele não apaga meses quitados.

## Monitoramento

Depois da publicação, acompanhar o deployment, o login administrativo/aluno e a ausência de cobrança ou mensagem indevida. Interromper ao primeiro sinal da lista abaixo.

## Interromper se

- O ref do projeto não for o esperado.
- O backup não estiver verificável.
- Uma cobrança ou mensagem sair para destinatário real sem origem válida.
- Um contrato já formalizado mudar de valor.
- A aprovação criar contrato ou cobrança duplicados.

## Rollback sem apagar dados

1. Reverter o frontend para o deployment anterior na Vercel.
2. Manter tabelas, colunas, contratos, pagamentos e o histórico de autorizações.
3. Não executar `DROP` de colunas, termos, consentimentos ou cobranças.
4. Se uma Edge Function precisar sair de uso, republicar a versão anterior. Os registros gravados permanecem.
5. Contratos e autorizações criados durante a janela não são apagados no rollback.

## Registro da publicação (2026-12-03)

- Commit publicado: `0a05a05` (fast-forward de `main`; PR #14 mergeado). Vercel Production: deployment `8268367107` (success) em https://faith-brothers-control.vercel.app.
- Backup anterior: `faith-brothers-prod-20261203.dump.age` e `faith-brothers-prod-sql-20261203.tar.gz.age` (restauração isolada validada; produção idêntica ao dump no momento da publicação). Preservados, sem retenção destrutiva.
- Ordem executada: backup/verificação de atualidade -> `db push` das nove migrações -> deploy de `image-consent`, `register-student` (`--no-verify-jwt`, como já estava em produção) e `generate-monthly-billings` -> merge/deploy do frontend -> verificação.
- Agendamentos: `expire-elapsed-student-contracts` (03:20 UTC) e os workflows do GitHub Actions não foram alterados; nenhuma execução caiu na janela de publicação e a fila de WhatsApp não tinha mensagens pendentes. Nenhuma cobrança ou mensagem foi gerada.
- Autenticação preservada: chaves, JWT e secrets de produção não foram alterados.
- Dados: 1 aluno, 0 contratos, 0 cobranças, 41 planos, 7 usuários, 12 papéis, idênticos antes e depois.
- Autorização de imagem: coleta DESLIGADA em produção (nenhuma academia habilitada). A ativação depende da confirmação do conteúdo do termo pela administração da academia, via `set_image_consent_collection`.
- Backup pós-publicação: `faith-brothers-prod-20261203-post-publish.dump.age` e `faith-brothers-prod-sql-20261203-post-publish.tar.gz.age` (63 migrações, inclui as tabelas de autorização de imagem; descriptografia e `pg_restore` validados). Chave `age` fora do repositório, com ACL restrita ao operador.
- Pendência do operador: copiar os arquivos `.age` para armazenamento fora desta máquina e guardar a chave `age` em local separado.
## Atualização complementar (2026-12-03) — padronização dos cadastros
- Commit publicado: `28f4efe` em `main` (Vercel Production: success). Edge Function `register-student` implantada em produção (sem novas migrações).
- Cadastros público adulto, menor e familiar: vínculo automático com a Faith Brothers (validado no backend), sem seletor de academia nem textos de plano/pagamento ou revisão jurídica; responsável legal (nome completo, *) obrigatório para menores no frontend e no backend, reaproveitado no termo de imagem e reutilizável entre menores da mesma família.
- Coleta de autorização de imagem continua desativada por padrão; nenhuma alteração de dados ou de preços/planos.

## Atualização (2026-12-03) — plano personalizado em todos os caminhos administrativos
- Causa: "Vincular/Alterar plano" (`StudentPlanEditor`) usava uma lista única de planos, sem a opção personalizada; "Novo aluno" (individual e familiar) e "Definir modalidade" do veterano também só aceitavam plano do catálogo.
- Correção: formulário comercial único (`CommercialTermsFields`) reutilizado na aprovação, em Vincular/Alterar plano, no Novo aluno, no cadastro familiar administrativo e na modalidade do veterano. Individual mostra só planos individuais por vigência; familiar mostra só os planos que cobrem a quantidade de integrantes; a opção personalizada fica sempre visível e as condições de pagamento aparecem depois de definido o plano.
- Migração `20261203200000_admin_define_commercial_terms.sql` (somente funções): `define_student_commercial_terms` (admin) reaproveitada por `approve_enrollment_with_terms`; termos aplicados anteriores ficam `superseded`; `update_student_plan`/`approve_student_plan_change` limpam o valor combinado; cadastros administrativos sem plano de catálogo não disparam a trava de coleta de imagem do cadastro público.
- Backup: `faith-brothers-prod-20261203-custom-plan.dump.age` e `faith-brothers-prod-sql-20261203-custom-plan.tar.gz.age` (descriptografia e `pg_restore` validados; cópia em `D:\FaithBrothers_Backups\custom-plan-20261203`). Migração aplicada antes numa restauração isolada (`--network none`): dados idênticos antes/depois e teste funcional com `ROLLBACK`.
- Homologação: todos os caminhos validados na interface (individual e familiar, persistência conferida no banco); nenhuma cobrança criada e nenhuma mensagem enviada (`WHATSAPP_SEND_ENABLED=false`).
- Ordem: backup -> `db push` da migração -> deploy de `register-student` (`--no-verify-jwt`) -> push de `main` (Vercel).