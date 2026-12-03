# Homologação técnica — Faith Brothers Control

Este relatório descreve o ambiente de homologação verificado para auditoria independente do ChatGPT Work. Ele não autoriza publicação em produção, não executa merge e não substitui a revisão jurídica da minuta de autorização de imagem.

## Versão

- Repositório: `andrecruzdevbr/faith-brothers-control`
- Branch: `feat/admin-enrollment-image-consent`
- Pull request: https://github.com/andrecruzdevbr/faith-brothers-control/pull/14
- Último commit de código de aplicação verificado em navegador e banco: `dd58c0a` (`fix: derive admin validation and revocation state from image consent events`) em `feat/admin-enrollment-image-consent`, estendido na branch `wip/controle-imagem-recuperacao` pelo commit `389a935` (`wip: gate image consent collection pending database validation`) e correção Windows CRLF `867185e`.
- Preview mais recente do controle de ativação (`867185e`): https://faith-brothers-control-8ev781t41-acruz6-1494s-projects.vercel.app (verificado com coleta desativada por padrão em `apbksfaztfkxshxffpik`).
- Commits de correção e migração de chaves nesta rodada:
  - `186877c` (`chore: migrate Edge Functions and frontend callers to modern Supabase keys`)
  - `2192be8` (`fix: preserve supabase rpc receiver and normalize empty public family planId`)
  - `ac2c809` (`fix: declare WinAnsiEncoding on consent PDF Helvetica font`)
  - `4817c46` (`fix: refresh /alunos image consent table immediately after admin actions`)
  - `dd58c0a` (`fix: derive admin validation and revocation state from image consent events`)
- Commits posteriores apenas de documentação (`docs/HOMOLOGACAO_FINAL.md` e `docs/PUBLICACAO.md`) não alteram o código nem o bundle compilado.

## Preview

- Deployment de aplicação verificado end-to-end: `dpl_GeAv7wXTjUUSKHdJiuVfJYZKj6Ee`
- URL verificada do código `dd58c0a`: https://faith-brothers-control-209i1h1rd-acruz6-1494s-projects.vercel.app
- Deployment anterior também verificado na Seção 2: `dpl_HKDQGmqiojEyH7zKCh6MZ5jGLyzp` (`https://faith-brothers-control-3z5ntklui-acruz6-1494s-projects.vercel.app`, commit `4817c46`)
- Alias estável da branch (aponta sempre para o último deployment `Ready` da branch): https://faith-brothers-control-git-feat-ad-ce4719-acruz6-1494s-projects.vercel.app
- O bundle servido em `209i1h1rd` contém o ref de homologação `apbksfaztfkxshxffpik` e a chave moderna `sb_publishable_`, sem nenhuma referência ao ref de produção `wojqjxtaqjasnfhbotxi` nem a JWT legado `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9`.
- Variáveis efetivas do ambiente Preview na Vercel (`vercel env ls preview`): `VITE_SUPABASE_URL`, `VITE_SUPABASE_PROJECT_ID` e `VITE_SUPABASE_PUBLISHABLE_KEY`; `VITE_SUPABASE_ANON_KEY` foi removida do Preview.
- Sem sessão da Vercel (ou token `x-vercel-protection-bypass`), a URL responde com SSO da Vercel (o Preview não é público).

Produção continua intocada em https://faith-brothers-control.vercel.app e no projeto `wojqjxtaqjasnfhbotxi`.

## Encerramento do incidente de segurança (somente homologação `apbksfaztfkxshxffpik`)

Todas as ações autorizadas foram executadas exclusivamente no projeto `apbksfaztfkxshxffpik`:

1. **Chaves modernas configuradas**: `publishable` (`89c17632-81a1-4bce-863f-4ca120425991`, prefixo `sb_publishable_PgFKM`) e `secret` (`9569a83a-9c7b-461a-a3ec-b9aa7364effa`, prefixo `sb_secret_jwR_3`).
2. **Edge Functions e segredos**: `_shared/api-keys.ts` e `_shared/supabase.ts` passaram a utilizar `SUPABASE_PUBLISHABLE_KEYS` e `SUPABASE_SECRET_KEYS`, preservando fallback compatível para produção. Todas as 7 Edge Functions foram republicadas em `apbksfaztfkxshxffpik` (`generate-monthly-billings` v30, `image-consent` v9, `record-attendance` v9, `send-whatsapp` v23, `asaas-webhook` v27, `process-whatsapp-queue` v26, `register-student` v28), mantendo autenticação e verificação de perfil/RBAC intactas.
3. **Rotação assimétrica e revogação de JWT legado**: chave ES256 rotacionada para `50c3b6fb-53e6-492f-9c4c-97427064a4a3` (`in_use`; anterior `4534872a-a092-4cf3-b3a1-019a0b0c0fad` em `previously_used`). A chave de assinatura HS256 legada (`8fef66ef-8700-43e7-8920-986e95ef7d30`) foi definitivamente revogada (`status: revoked`, `public_jwk: null`).
4. **Chaves legadas desativadas**: `legacy_api_keys.enabled = false` (`anon` prefixo `LQO7J` e `service_role` prefixo `9AH-v` desativadas).
5. **Provas negativas e positivas após revogação**:
   - Rest, Auth Admin e Edge Functions (`Authorization: Bearer` e `apikey`) com as chaves legadas retornaram **HTTP 401**.
   - Chamadas com `sb_secret_` e `sb_publishable_` retornaram **HTTP 200** (e `400` esperado de validação quando sem payload).
   - Todas as contas fictícias autenticadas reautenticaram com sucesso via `sb_publishable_`, recebendo tokens `alg: ES256`, `kid: 50c3b6fb-53e6-492f-9c4c-97427064a4a3` e mantendo RBAC (`register-student` `search_students` retornando `200` para admin e `403` para aluno sem permissão).

## Banco

Homologação: `apbksfaztfkxshxffpik`.

Migrações aplicadas e registradas, nesta ordem:

1. `20261202180000_admin_enrollment_image_consent.sql`
2. `20261202180100_apply_admin_commercial_approval.sql`
3. `20261202180200_family_negotiated_total.sql`
4. `20261202180300_restrict_image_consent_status.sql`
5. `20261202180400_confirm_custom_contract_without_plan.sql`
6. `20261202180500_in_person_monthly_confirmation.sql`
7. `20261202180600_cast_in_person_billing_status.sql`
8. `20261202180700_image_consent_recorded_seq.sql`
9. `20261203100000_image_consent_collection_control.sql` (controle por academia com `enabled = FALSE` por padrão, audit log, triggers de bloqueio e `pg_advisory_xact_lock`; aplicado em `apbksfaztfkxshxffpik` junto com redeploy de `register-student` e `image-consent`).

Produção (`wojqjxtaqjasnfhbotxi`) não recebeu nenhuma dessas migrações, nem alteração de chaves, variáveis Vercel ou deployments. A ordem de publicação e rollback está em `docs/PUBLICACAO.md`.

## Isolamento

- A CLI do Supabase foi usada sempre com `--remote=apbksfaztfkxshxffpik`.
- As variáveis de produção na Vercel (`vercel env ls production`) permanecem intactas (criadas há 127 dias, incluindo compatibilidade legada).
- `WHATSAPP_SEND_ENABLED` permanece `"false"` em `apbksfaztfkxshxffpik` (digest SHA256 `fcbcf165908dd18a9e49f7ff27810176db8e9f63b4352213741664245224f8aa`). O total de mensagens `sent` em `whatsapp_messages` permaneceu inalterado (`3`).
- `billings` com `asaas_payment_id` permaneceu inalterado (`2`). Nenhuma cobrança Asaas (nem sandbox nem produção) foi emitida pelos testes.
- O único cron ativo no banco (`expire-elapsed-student-contracts`) não faz chamadas HTTP, Asaas ou WhatsApp.

## Contas fictícias

Todas as contas existem somente em homologação (`apbksfaztfkxshxffpik`), preservando os registros anteriores `HOMOLOG`, `HOMOLOG FIN` e `HOMOLOG RUN`.

| WhatsApp | Papel | Uso |
|---|---|---|
| 11900000001 | administrador | localizar cadastros, aprovar termos comerciais, validar/revogar imagem e operar o financeiro interno |
| 11900000002 | aluno | contrato anual no cartão (R$ 1.980,00 / 12 meses pagos); testado também no ciclo completo de imagem (PDF, revogação, nova manifestação) |
| 11900000003 | aluno | contrato negociado de R$ 900 em 6 meses, sem plano de catálogo ("Plano negociado") |
| 11900000004 | aluno | mensalidade presencial quitada (R$ 180) |
| 11900000005 | aluno | responsável da família, obrigação de R$ 350 |
| 11900000006 | sem autenticação | menor da mesma família |
| 11900000007 | aluno | sem permissão administrativa (usado na prova de RBAC `403`) |
| 11900000008 | sem autenticação | cobrança usada na confirmação concorrente |
| 11988110001 | aluno | E2E público: adulto com autorização inicial, aprovação presencial R$ 190, PDF, revogação e nova manifestação |
| 11988110002 | aluno | E2E público: adulto com recusa inicial, aprovação presencial R$ 190, validação administrativa (`NÃO AUTORIZADO`) e PDF |
| 11988110003 | aluno | E2E público: menor com responsável legal (`HOMOLOG E2E Guardiao Legal`), revogação, link único `/autorizacao-imagem/:token` e validação |
| 11988110004 | aluno | E2E público: âncora da família (`HOMOLOG E2E Familia Ancora`) + adulto (`Conjuge`) + menor (`Filho`), aprovação familiar R$ 510 em dinheiro |

O login na interface pede WhatsApp e senha. As senhas não são versionadas neste arquivo; residem exclusivamente em `credentials/homolog-accounts.json` (ignorado pelo Git) e devem ser entregues ao auditor do ChatGPT Work por canal privado fora do repositório, junto ao acesso autorizado de SSO/Preview Bypass da Vercel.

## O que o auditor pode fazer

- Entrar com as contas acima no Preview definitivo apontado para `apbksfaztfkxshxffpik` (usando sessão Vercel autenticada ou bypass autorizado pela administração do projeto).
- Consultar os cadastros públicos E2E aprovados, contratos anuais/negociados, mensalidades presenciais, histórico imutável de autorizações de imagem e geração de PDFs.
- Testar novos fluxos em homologação usando exclusivamente dados fictícios e modalidade presencial/sem cobrança externa real.

## O que permanece bloqueado

- Merge do PR #14 e publicação em produção.
- Escrita em `wojqjxtaqjasnfhbotxi` ou no deployment de produção.
- Cobrança Asaas real e disparo de WhatsApp/e-mail para destinatários reais.
- Alteração de preço oficial, contrato histórico ou mês já quitado.

## Evidências obtidas

### Seção 2 — Cadastros públicos e aprovação comercial pela interface (Playwright no Preview)

- Verificado em `/cadastro` (individual e Wizard Familiar) que **nenhum** seletor de plano, preço, forma de pagamento, parcelas, frequência contratada, duração ou escolha de iniciante/veterano é exibido ao público.
- Concluídos via interface os 4 envios públicos fictícios:
  1. Adulto com autorização (`HOMOLOG E2E Adulto Autoriza`, `11988110001`).
  2. Adulto com recusa (`HOMOLOG E2E Adulto Recusa`, `11988110002`).
  3. Menor com responsável legal (`HOMOLOG E2E Menor Responsavel`, `11988110003`, guardião `HOMOLOG E2E Guardiao Legal`).
  4. Família com adultos e menores (`HOMOLOG E2E Familia Ancora`, `HOMOLOG E2E Familia Conjuge`, `HOMOLOG E2E Familia Filho`), recebendo sequências distintas na mesma transação (`recorded_seq` 18, 19 e 20).
- Concluídas pelo administrador (`11900000001`) em `/alunos` a definição comercial e aprovação em `Dinheiro` de todos os 6 novos alunos (`status = 'ativo'`, `enrollment_commercial_terms` gravados, cobrança presencial sem geração Asaas).

### Seção 3 — Autorizações de imagem, PDF, revogação e histórico (Playwright no Preview `209i1h1rd`)

- **Consulta e termo integral**: verificado texto integral da minuta `2026-12-02-minuta-1` e hash de integridade na modal `Termos` e em `/meu-perfil`.
- **Geração, download e leitura visual do PDF**: comprovantes PDF gerados e abertos em Chromium (`autorizacao-imagem-*.pdf`, ~2,6 KB, `/Encoding /WinAnsiEncoding`) para adulto com autorização (`AUTORIZO`), adulto com recusa (`NÃO AUTORIZO` após validação) e `HOMOLOG AUTH Anual` (`AUTORIZO`), com acentuação portuguesa íntegra.
- **Revogação e nova manifestação**:
  - `HOMOLOG E2E Adulto Autoriza`: revogado -> `REVOGADO` confirmado na modal e na tabela `/alunos` -> nova manifestação `AUTORIZO` via `/meu-perfil` -> atualizado para `AUTORIZADO` com histórico preservado; `/meu-financeiro` preservado (R$ 190,00 presencial).
  - `HOMOLOG E2E Menor Responsavel`: revogado -> `REVOGADO` -> admin gerou link de uso único `/autorizacao-imagem/:token` -> responsável registrou `NÃO AUTORIZO` -> admin clicou `Registrar validação de identidade` -> status atualizado imediatamente para `NÃO AUTORIZADO` tanto na modal quanto na tabela `/alunos`.
  - `HOMOLOG AUTH Anual` (`11900000002`): registrou `AUTORIZO` em `/meu-perfil` -> admin baixou PDF e revogou (`REVOGADO`) -> titular registrou `NÃO AUTORIZO` em `/meu-perfil` -> atualizado para `NÃO AUTORIZADO` na modal e na tabela `/alunos` com histórico (`manifestacao`, `revogacao`, `manifestacao`). Tela `/meu-financeiro` confirmou preservação total do contrato anual (R$ 1.980,00, 12 meses pagos de ago/2026 a jul/2027).
- **Integridade do banco por `recorded_seq`**: consulta read-only confirmou `32` registros em `student_image_consents` (`max(recorded_seq) = 32`) e `55` eventos em `image_consent_events` (`max(recorded_seq) = 55`), sem perda nem sobrescrita de histórico.

### Suite automatizada após o último código de aplicação (`867185e`)

- **Vitest**: `61` arquivos de teste, `563` testes aprovados (`npx.cmd vitest run`).
- **TypeScript**: `tsc -p tsconfig.app.json --noEmit` aprovado sem erros.
- **ESLint**: aprovado nos arquivos alterados (`389a935` + `867185e`).
- **Build de produção (`npm run build`)**: aprovado sem erros.
- **Testes reais em PostgreSQL 17.12 isolado (container `--network none`)**:
  - Todas as `63` migrações aplicadas sem erros até `20261203100000`.
  - Permissões/RLS, isolamento por academia, cadastros individual e familiar com coleta desativada (`SEM REGISTRO DE AUTORIZAÇÃO`), aprovação comercial (`ativo` + cobrança `in_person`), bloqueio de `record_own_image_consent`, `create_image_consent_invite`, `consume_image_consent_invite` e `INSERT` direto com `42501`, preservação de histórico (`32` registros / `55` eventos intactos em `apbksfaztfkxshxffpik`), revogações e validações administrativas funcionando com coleta desligada, e corrida concorrente em 2 sessões reais (`pg_advisory_xact_lock`).
  - **Round-trip lógico isolado (`pg_dump` -> `pg_restore`)**: validado localmente (`358 581` bytes, `475` entradas TOC, `32` tabelas `public`, `5` `auth`). A recuperação do dump criptografado real em Google Drive (`FaithBrothers_Backups/*.dump.age` + `FaithBrothers_KeyEnvelope`) permanece pendente na estação por ausência local dos arquivos, `rclone`/`age` e sessão autenticada do `gh`.
- Cobertura anterior mantida: responsividade e axe em Chromium, Firefox e WebKit (`94` testes nas larguras de 320 a 3840 px e zoom 200%) e testes concorrentes de cobrança presencial (`FOR UPDATE`).

## Dependências

`npm audit --omit=dev` mantém três avisos conhecidos sem correção sem quebra de versão maior (`react-router`, `react-router-dom`, `zod`), cujo contexto de uso foi verificado (`safeInternalPath`, rotas estáticas sem SSR, formulários curtos no cliente). Não foi executado `npm audit fix --force`.

## Condições externas

- A minuta `2026-12-02-minuta-1` permanece sujeita à revisão jurídica antes de eventual publicação em produção.
- A auditoria independente do ChatGPT Work e a autorização explícita de publicação precedem qualquer alteração em produção (`wojqjxtaqjasnfhbotxi`).
- Procedimento de publicação, migração controlada de chaves e rollback sem perda de dados em `docs/PUBLICACAO.md`.
