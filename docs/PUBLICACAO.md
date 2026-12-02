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

## Ordem, somente depois da homologação aprovada

1. Aplicar, nesta ordem, as migrações ainda não presentes no histórico:
   - `20261202180000_admin_enrollment_image_consent.sql`
   - `20261202180100_apply_admin_commercial_approval.sql`
   - `20261202180200_family_negotiated_total.sql`
2. Publicar as funções `register-student`, `generate-monthly-billings` e `image-consent` no mesmo projeto em que a migração foi aplicada.
3. Publicar o frontend somente quando as variáveis públicas apontarem para esse projeto.
4. Smoke test com usuário fictício: login, cadastro pendente, aprovação e consulta financeira.

As três migrações deste PR ainda não foram aplicadas em nenhum banco por esta entrega. Como não há histórico aplicado, não foi criada migração complementar.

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
