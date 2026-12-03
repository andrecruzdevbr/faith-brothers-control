# Homologação técnica — Faith Brothers Control

Este relatório descreve o ambiente que o auditor independente pode usar. Ele não autoriza publicação e não substitui a revisão jurídica da minuta de imagem.

## Versão

- Repositório: `andrecruzdevbr/faith-brothers-control`
- Branch: `feat/admin-enrollment-image-consent`
- Pull request: https://github.com/andrecruzdevbr/faith-brothers-control/pull/14
- O Preview verificado em `/cadastro` e no bundle foi o de `1ac961fd14865983134ff354fc39f5c56cb866b9`, deployment `dpl_HCqw3stGBKqBqrwjThpnTJ8KNmmU`.
- Commit da aplicação com o rótulo "Plano negociado", os testes de navegador e este relatório: `e20447416483cb533ee4b3b6e20771b1c0004c99`.
- O deployment desse commit é o Preview definitivo quando a Vercel o marca como Ready. Um commit posterior que só ajuste este texto não altera o bundle.

## Preview

- Deployment definitivo: `dpl_GqKxvz2ihiD9SDmrBWBGyrpKhq93`
- URL: https://faith-brothers-control-acqq2t1sh-acruz6-1494s-projects.vercel.app
- Estado lido na CLI: Ready
- GitHub marcou o commit `e20447416483cb533ee4b3b6e20771b1c0004c99` como deployment concluído nesse mesmo identificador
- O deployment anterior `dpl_HCqw3stGBKqBqrwjThpnTJ8KNmmU` corresponde a `1ac961fd14865983134ff354fc39f5c56cb866b9`, no qual o bundle foi lido e continha a homologação
- Alias da branch: https://faith-brothers-control-git-feat-ad-ce4719-acruz6-1494s-projects.vercel.app
- `/cadastro` do deployment definitivo abriu no navegador autenticado na Vercel e mostrou cadastro individual e familiar, sem seletor de plano
- O bundle do deployment anterior, `assets/index-C9F_vqms.js`, contém `https://apbksfaztfkxshxffpik.supabase.co`. Os dois deployments usam o mesmo ambiente de Preview da Vercel. O HTML do deployment definitivo traz o identificador `dpl_GqKxvz2ihiD9SDmrBWBGyrpKhq93`
- Sem sessão da Vercel, a mesma URL responde 302 para o SSO. O Preview não está público

Produção continua em https://faith-brothers-control.vercel.app e no projeto `wojqjxtaqjasnfhbotxi`. Nenhum dos dois foi alterado.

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

Produção não recebeu nenhuma delas. A ordem de publicação e o rollback estão em `docs/PUBLICACAO.md`.

## Isolamento

- A CLI do Supabase foi usada sempre com `--remote=apbksfaztfkxshxffpik`
- O bundle do Preview aponta para esse projeto
- Asaas de homologação permanece no sandbox; esta execução não criou cobrança
- WhatsApp permanece desligado. Nenhum envio foi habilitado e nenhum destinatário real foi usado
- O cron `expire-elapsed-student-contracts` não chama HTTP, Asaas nem WhatsApp
- Os workflows de cobrança, aniversário e fila de WhatsApp recusam este projeto

## Contas fictícias

Foram criadas só em homologação. Os registros antigos `HOMOLOG`, `HOMOLOG FIN` e `HOMOLOG RUN` foram preservados.

| WhatsApp | Papel | Uso |
|---|---|---|
| 11900000001 | administrador | localizar cadastros e operar o financeiro interno |
| 11900000002 | aluno | contrato anual no cartão, 12 meses pagos, sem cobrança extra |
| 11900000003 | aluno | contrato negociado de R$ 900 em seis meses, sem plano de catálogo |
| 11900000004 | aluno | mensalidade presencial quitada |
| 11900000005 | aluno | responsável da família, uma obrigação de R$ 350 |
| 11900000006 | sem autenticação | menor da mesma família |
| 11900000007 | aluno | sem permissão administrativa |
| 11900000008 | sem autenticação | cobrança usada na confirmação concorrente |

O login da interface pede o WhatsApp e a senha. A senha não está neste arquivo. Ela fica somente em `credentials/homolog-accounts.json`, que o Git ignora, na estação em que as contas foram criadas. Quem for auditar em outra máquina precisa receber esse arquivo por um meio privado, fora do repositório. Não há envio de e-mail nem de WhatsApp nesse acesso.

## O que o auditor pode fazer

- Entrar com as contas acima no Preview ou numa instância local apontada para `apbksfaztfkxshxffpik`
- Consultar cadastro, aprovação já aplicada, contrato, meses cobertos e autorização de imagem
- Confirmar recebimento presencial apenas das cobranças fictícias ainda abertas, pelo administrador de teste

## O que permanece bloqueado

- Publicação e merge
- Escrita em produção
- Cobrança Asaas, inclusive sandbox, nesta auditoria
- Envio de WhatsApp ou e-mail
- Alteração de preço oficial, contrato histórico ou mês já quitado

## Evidências já obtidas

- O aluno anual, autenticado pela própria sessão, lê 12 meses pagos. A tela Meu Financeiro mostra cobertura de 12 meses, todos pagos, e nenhuma cobrança adicional. As 12 parcelas exibidas são as da operadora.
- O aluno do contrato negociado lê 6 meses pagos, total 900 e `plan_id` nulo. A tela mostra os seis meses pagos e nenhuma cobrança adicional. O rótulo passou a dizer "Plano negociado" quando o contrato já está quitado e não há plano de catálogo.
- A mensalidade presencial de R$ 180 aparece paga.
- A família mostra uma obrigação de R$ 350, com vencimento em 15/08/2026. Como a data real da execução é posterior, a interface a mostra vencida. O comportamento de dia 15 dentro do prazo e dia 16 vencido foi comprovado no banco com data controlada, não pelo relógio do navegador.
- Duas sessões administrativas confirmaram ao mesmo tempo a cobrança de R$ 160 da conta de concorrência. A função trava a linha com `FOR UPDATE` e a segunda sessão devolve a mesma cobrança. Restou uma linha, status pago, valor 160. O aluno sem permissão recebeu recusa.
- Manifestações de imagem criadas na mesma transação passam a ter `recorded_seq`. A vigente é a de maior sequência. O dono com identificador nulo não consulta o registro. O papel anônimo não executa a função.
- Vitest aprovou 548 testes em 59 arquivos. TypeScript e o ESLint dos arquivos alterados passaram. O build de produção local contém o ref de homologação e não contém o ref de produção.
- Chromium, Firefox e WebKit percorreram as contas autenticadas, as larguras públicas de 320 a 3840 px, a altura de 360 px e o zoom de 200% em 390 e 1280 px. O axe das rotas públicas `/login`, `/cadastro` e `/recuperar-senha` não apontou violação grave ou crítica. A primeira leva com oito processos estourou tempo e derrubou o WebKit por contenção; a repetição com dois processos passou 94 testes no Firefox e no WebKit.
- As rotas autenticadas de responsividade não foram varridas nas 18 larguras. A evidência de layout autenticado é a das telas financeiras e administrativas exercitadas nos três navegadores.

## Dependências

`npm audit --omit=dev` mantém três avisos, sem correção que não seja uma versão maior:

- `react-router` alto, até 7.18.2. O caminho alcançável depois do login passa por `safeInternalPath`, que recusa barra invertida, tabulação, quebra de linha e URL externa. Não há SSR, então a injeção de construtor na hidratação não se aplica. As rotas da aplicação são estáticas.
- `react-router-dom` moderado, pelo mesmo pacote.
- `zod` alto, abaixo de 4.6.6. O uso está no navegador, em formulários curtos. Nenhuma Edge Function importa `zod`.

Não foi executado `npm audit fix --force`. Avisos de ferramenta de teste e de servidor de desenvolvimento não entram no bundle publicado.

## Condições externas

- A minuta de autorização de imagem continua pendente de revisão jurídica.
- A auditoria independente e a autorização de publicação vêm depois deste relatório.
- O procedimento de backup, restauração, fumaça, monitoramento e rollback está em `docs/PUBLICACAO.md`. O rollback não apaga aluno, contrato, pagamento, autorização nem mês quitado.
