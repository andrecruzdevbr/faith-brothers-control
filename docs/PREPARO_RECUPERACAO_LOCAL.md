# Preparação de recuperação isolada

O script `scripts/faith-recovery-preflight.ps1` é um **pré-diagnóstico**, não uma
rotina de restauração. Não executa migrações, não conecta a bancos e não modifica
backups. Ele ainda não foi executado ou validado em Windows neste ambiente.

Em uma máquina Windows autorizada, com `age` e `pg_restore` de fonte oficial já
instalados, execute no PowerShell, a partir da raiz do repositório:

```powershell
.\scripts\faith-recovery-preflight.ps1
```

Escolha o arquivo `.dump.age` e a identidade `age` local nas janelas de seleção.
Não envie a identidade, senha do envelope, dados ou saída detalhada ao chat. O
script relata SHA-256 do arquivo criptografado, tamanho, data, ferramentas e se
conseguiu descriptografar e ler o índice. Não grava o dump em arquivo, mas dados
descriptografados ficam temporariamente na memória do processo e podem estar
sujeitos à paginação ou aos dumps de falha do Windows. Ele limita o dump
descriptografado a 128 MiB e requer que a identidade já esteja acessível ao `age`;
ele não abre envelopes 7z. A execução pode interagir com a proteção da identidade.

O relatório opcional pode ser gravado com `-ReportPath` em um caminho novo;
ele não contém o caminho da identidade nem os itens do dump. Somente o índice do
arquivo é verificado pelo `pg_restore --list`: isso não prova a consistência de
todos os dados, autenticação, RLS ou restauração. SHA-256 comprova uma comparação
somente se houver um valor de referência confiável armazenado separadamente.

Antes de preparar uma restauração verdadeira, o operador técnico deve confirmar:

1. Um backup recente cujo arquivo foi encontrado e pode ser descriptografado; a
   identidade deve permanecer sob controle do proprietário.
2. Destino inteiramente novo e isolado, separado de produção **e** de staging,
   sem reutilização de volumes e com saída de rede bloqueada; não incluir
   credenciais de integrações ou segredos de produção nesse ambiente.
3. Compatibilidade da versão PostgreSQL, roles, extensões e esquemas gerenciados
   do Supabase antes de restaurar `public` e `auth`; um PostgreSQL genérico não
   comprova os serviços de autenticação ou Storage do Supabase.
4. Ausência de execução automática de agendamentos, triggers externos e webhooks
   durante a restauração e os testes; a cópia deve permanecer fora do alcance de
   Asaas e WhatsApp.
5. Validação de tabelas, integridade referencial, funções, políticas RLS, usuários,
   histórico de migrações e totais financeiros, sem publicar dados pessoais no
   relatório. Somente então aplicar as migrações candidatas **na cópia**.
6. Inventário e recuperação complementar de Storage, definições das Edge Functions,
   agendamentos, configurações e secrets por mecanismos autorizados. O dump atual
   cobre `public` e `auth`, não toda a infraestrutura.

Nenhuma dessas etapas está comprovada por este pré-diagnóstico. Não restaure o
dump no projeto de produção nem no projeto de staging existente. A limpeza deve
afetar apenas recursos identificados como criados para essa recuperação, após
confirmação de que não contêm dados únicos.
