# Minuta para revisão jurídica

Versão do texto: `2026-12-02-minuta-1`.
Situação: minuta pendente de revisão jurídica. Este documento não é parecer e não autoriza a publicação dos termos.

Os textos de adulto e de menor estão em `src/lib/image-consent.ts`.
Eles informam finalidade institucional, canais (site, redes oficiais e materiais institucionais), caráter facultativo, recusa sem bloqueio de matrícula, revogação gratuita e registro eletrônico da manifestação.
O registro guarda a versão, o corpo apresentado, a decisão, o papel de quem manifestou e um SHA-256 do texto. Não é assinatura digital certificada.

## O que a revisão precisa completar

Ainda não estão no termo, e não devem ser inventados:

- Razão social, CNPJ e endereço da academia.
- Encarregado ou canal oficial para pedidos de direitos do titular.
- Prazo e critério de retenção das imagens e do histórico de manifestações.
- Lista fechada dos canais de divulgação realmente usados.
- Procedimento operacional de interrupção de novos usos após revogação.
- Base legal escolhida pelo responsável jurídico, à luz da LGPD, do ECA e dos direitos de imagem.

## Regras já implementadas e que a revisão deve conferir

- Adulto manifesta por si.
- Menor não manifesta no lugar do responsável legal.
- A manifestação familiar é individual.
- Recusa e ausência de registro não desativam matrícula, plano ou pagamento.
- Administrador não converte recusa em autorização e não cria consentimento sem uma manifestação.
- Ao completar 18 anos, a manifestação do responsável não se converte em autorização do adulto.
- Histórico de consentimento é somente inserção.

A publicação definitiva dos termos depende de revisão profissional. Os demais testes técnicos podem continuar enquanto isso.
