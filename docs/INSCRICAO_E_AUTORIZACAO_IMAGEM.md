# Inscrição, condições comerciais e autorização de imagem

Este documento descreve a evolução em homologação na branch `feat/admin-enrollment-image-consent`.
As funções ainda não estão publicadas em produção e os textos de autorização são minutas.

## Inscrição pública

O cadastro familiar permanece disponível junto com o individual. O responsável financeiro informa os integrantes, o vínculo, a faixa e, para cada menor, o responsável legal. Cada pessoa registra a própria autorização de imagem. Menor não usa a decisão de outro integrante.

Plano, frequência, vigência, valor e pagamento continuam fora das duas modalidades. Na aprovação de uma família, o administrador escolhe um plano familiar oficial ou condições personalizadas daquele grupo. O valor não é multiplicado por integrante. Uma família que já tem condição aplicada não recebe um segundo contrato ao aprovar os demais.
O cadastro permanece pendente de aprovação. Nenhum contrato ou cobrança é criado nessa etapa.

A mensagem após o envio é:

“Seu cadastro foi realizado com sucesso! A administração da Faith Brothers entrará em contato para definir seu plano e as condições de pagamento.”

Campos comerciais enviados por uma requisição pública são descartados na função `register-student`.
A definição acontece somente por administrador, em `approve_enrollment_with_terms`.

## Aprovação administrativa

Antes de aprovar qualquer inscrição pendente, o administrador escolhe:

- um plano oficial ativo, sem precisar classificar o aluno como iniciante ou veterano;
- ou um plano personalizado, com nome, frequência, vigência, valor, pagamento, parcelas e vencimentos, gravado apenas no contrato daquele aluno.

Plano familiar oficial continua restrito a cadastro familiar, e plano individual oficial não é aplicado a um grupo familiar. O catálogo oficial não é alterado. O valor contratado fica em `enrollment_commercial_terms` e nas colunas `students.contracted_total_amount` e `students.contracted_monthly_amount`.
Inscrições antigas podem manter plano e frequência já informados, mas o administrador precisa conferir e confirmar essas condições antes da aprovação. Iniciantes, veteranos e planos familiares seguem essa confirmação. Contratos já formalizados não são reescritos.
A recusa da autorização de imagem não impede a aprovação.

## Autorização de imagem

A leitura do termo e o registro da decisão são obrigatórios. A autorização em si é facultativa.
Menor de 18 anos não registra a própria decisão: o responsável legal manifesta e a situação fica pendente de validação até haver conferência de identidade.
Aluno que completa 18 anos não herda automaticamente a autorização do responsável.

Estados: AUTORIZADO, NÃO AUTORIZADO, REVOGADO, PENDENTE DE VALIDAÇÃO e SEM REGISTRO DE AUTORIZAÇÃO.
Alunos antigos permanecem sem registro. Não há consentimento presumido e a ausência não desativa matrícula, plano ou pagamento.

O histórico é somente inserção. O comprovante PDF reproduz o texto e a decisão armazenados e não é assinatura digital certificada.
O identificador de integridade é o SHA-256 do texto da versão apresentada.

## Pendências antes da publicação

- Revisão jurídica da minuta, da identificação da academia, das finalidades, dos canais, da revogação, da retenção e da publicidade paga.
- O ambiente de homologação conhecido é o projeto Supabase `apbksfaztfkxshxffpik`, separado da produção `wojqjxtaqjasnfhbotxi`. Nesta máquina não há CLI autenticada do Supabase nem da Vercel, então as migrações não foram aplicadas e o isolamento do preview não foi conferido.
- Não aplicar as migrações em produção. Não enviar links ou mensagens reais durante a homologação.
