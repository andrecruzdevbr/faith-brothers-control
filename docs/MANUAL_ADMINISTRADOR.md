# Manual do administrador

Este manual descreve o fluxo da branch `feat/admin-enrollment-image-consent`.
Ele ainda não está publicado em https://faith-brothers-control.vercel.app.
As telas autenticadas não foram homologadas com sessão real nesta entrega.

## Aprovação individual

1. Abra Alunos e localize a inscrição pendente.
2. A aprovação só continua depois da confirmação comercial.
3. Escolha um plano oficial do catálogo ou um plano personalizado daquele aluno.
4. Confira frequência, vigência, valor contratado, forma de pagamento, parcelas e vencimentos no resumo.
5. Confirme. A escolha da forma de pagamento não marca a cobrança como paga.
6. A recusa de uso de imagem não impede a aprovação.

Iniciante e veterano são categorias antigas. Uma inscrição nova não precisa delas. Cadastros e contratos já formalizados permanecem como estão.

## Aprovação familiar

1. O cadastro familiar chega pendente, com responsável financeiro e integrantes.
2. Selecione um plano familiar oficial ou registre condições personalizadas do grupo.
3. O valor do pacote não é multiplicado pelo número de integrantes.
4. Aprovar os demais integrantes reutiliza a condição já aplicada. Não cria um segundo contrato.
5. A cobrança recorrente, quando existir, fica no aluno âncora. Integrante coberto não deve gerar cobrança própria.

## Planos e pagamentos

Planos oficiais, frequências, vigências e preços do catálogo continuam iguais.
O valor negociado fica em `enrollment_commercial_terms` e em `students.contracted_total_amount` e `students.contracted_monthly_amount`.
Alterar o catálogo depois não reescreve um contrato já gravado.

Formas usadas pelo sistema: PIX, boleto, cartão de crédito, cartão de débito e dinheiro.
Boleto continua sendo a cobrança recorrente do Asaas, com o vencimento já configurado da academia.
PIX e pacotes de três, seis ou doze meses continuam quitados numa única confirmação. As parcelas da operadora do cartão não viram novas mensalidades. Os meses já pagos permanecem pagos.
Mensalidade presencial é outra condição: vigência de um mês, em dinheiro, débito ou crédito, sem parcelamento do pacote. Cada competência vence no dia gravado na condição, que nas novas mensalidades é o dia 15, e segue no prazo durante esse dia inteiro. No dia seguinte, a competência ainda pendente aparece como vencida para o administrador. A confirmação registra o valor da competência, a data do recebimento e quem confirmou. Ela não emite boleto, não envia WhatsApp e não quita os meses seguintes.
Um vencimento já gravado com outro dia não é reescrito.

## Autorização de imagem

Em Alunos, a seção Termos e autorizações mostra AUTORIZADO, NÃO AUTORIZADO, REVOGADO, PENDENTE DE VALIDAÇÃO ou SEM REGISTRO DE AUTORIZAÇÃO.
A validação de identidade registra um evento. Ela não transforma uma recusa em autorização nem cria consentimento para quem não manifestou.
O PDF reproduz o texto e a decisão armazenados. Não é assinatura digital certificada.
A revogação é gratuita e não cancela matrícula, plano ou pagamento.
Aluno antigo sem registro permanece sem autorização. Não há consentimento presumido.

## Celular

O menu, as tabelas e os diálogos devem caber na largura da tela. Tabelas largas rolam dentro da própria área, sem esconder o restante da página.
