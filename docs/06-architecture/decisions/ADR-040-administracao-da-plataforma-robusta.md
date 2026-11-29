# ADR-040 — Administração da plataforma: papéis, serviços, modelos de IA, suporte, avisos e backups

- **Estado:** ACEITE (2026-11-28, decisão do proprietário: pedido «admin robusto» + quiz de 4 decisões). Detalhes marcados «por omissão» são do assistente e ficam a ratificar (OP-144..OP-150).
- **Emendado por ADR-041** (§1: contas de administrador próprias, criadas por convite).
- **Emenda:** ADR-023 (administração de contas) e ADR-039 §modelos. Não altera a regra R10/D4: o administrador **nunca** acede a dados de saúde.

## Contexto
O painel só tinha contas, clínicas, profissionais, especialidades e moderação; um único nível de administrador, criado por CLI; interruptores de serviço só por variável de ambiente (com reinício); modelos de IA fixos no código da web; backups só por script na VPS; nenhuma forma de a equipa falar com os utilizadores.

## Decisões

### 1. Papéis de administrador (decidido)
Três papéis, guardados em `users.admin_role` (com `platform_role = PLATFORM_ADMIN`): `SUPER_ADMIN`, `SUPPORT`, `MODERATOR`. Matriz em `authorization.md` §7. Aplicada num **único guarda** montado em `/admin/*` (nega por omissão), que lê papel e estado da conta **na base de dados em cada pedido** (revogação imediata, sem a cache de 60 s). Administradores existentes passam a `SUPER_ADMIN`; a CLI `create-platform-admin` cria (ou recupera) um `SUPER_ADMIN`.
Por omissão (**substituído por ADR-041**: contas de administrador próprias, por convite): só se promove uma conta **já registada, ativa e sem família** (a conta de administrador não acede a dados de saúde, logo promover quem tem família cortava-lhe o acesso); ninguém altera o próprio papel; fica sempre pelo menos um `SUPER_ADMIN` ativo; só um `SUPER_ADMIN` suspende, reativa ou repõe o acesso de outro administrador.

### 2. Desligar serviços (decidido; lista por omissão)
Interruptores persistidos (`platform_settings`), efeito em ≤ 10 s, sem reinício, com mensagem opcional ao utilizador e auditoria. Um serviço desligado responde `503 SERVICE_DISABLED` às **ações novas**; a leitura e a retirada de consentimentos continuam. Catálogo fechado: registo de famílias, registo de profissionais, pesquisa de profissionais, novas marcações, mensagens com profissionais, partilha de registos, envio de documentos, assistente de IA, pedidos de suporte. **Não se podem desligar** pelo painel: iniciar sessão, registos de saúde, medicação e lembretes, exportação e eliminação de dados. A receita digital continua **só** em variável de ambiente (gate jurídico, BR-MKT-79). `AI_ASSISTANT_ENABLED` é o **teto**: desligado no servidor, o painel não o liga.

### 3. Modelos de IA (decidido: «modelos e fornecedores»)
O administrador liga/desliga cada fornecedor (`GEMINI`, `CLAUDE`, `OPENAI`) e escolhe o modelo principal e o de reserva. A ADR-039 mantém-se: chave/conta do utilizador, chamada direta do dispositivo, **sem chave da Vita e sem relé**. A web lê a configuração em `GET /platform/config`; o servidor recusa consentimento novo e sessões de um fornecedor desligado. Identificadores de modelo validados por padrão fechado (entram num URL).

### 4. Chat de suporte e avisos (decidido: nos dois sentidos + avisos)
Módulo `support`. **Conversas de suporte** entre utilizador (`User`) e a equipa: qualquer dos lados abre; várias por utilizador; fecho e reabertura pela equipa. **Avisos**: título e texto escritos pela equipa, para utilizadores escolhidos (`SUPPORT` e `SUPER_ADMIN`) ou grupos — todos, administradores de família, sem família — (só `SUPER_ADMIN`); sempre na caixa da app, opcionalmente push e e-mail, respeitando as preferências do utilizador. Entrega por *outbox* e job no `worker`. A notificação de nova mensagem de suporte é **genérica** (sem conteúdo).
Por omissão: **só utilizadores `User`** (contas de profissional e de clínica ficam fora, OP-144); sem anexos; ambas as interfaces avisam para não escrever dados de saúde.

### 5. Backups (decidido: estado + executar agora; sem restauro nem descarregamento no painel)
Serviço `backup` no compose (imagem Postgres + `openssl`), sem porta nem acesso ao Docker: lê os pedidos e o horário na base de dados, faz `pg_dump | openssl` (mesmo formato de `backup-postgres.sh`, compatível com `restore-postgres.sh`), aplica a retenção e regista o resultado. A API **só escreve o pedido e lê o estado**; a frase-chave existe só no serviço `backup`. Retenção entre 7 e **30** dias (N6: os dados apagados desaparecem dos backups em ≤ 30 dias). Cobre **só o PostgreSQL** (ficheiros do MinIO continuam OP-145); o painel di-lo.

## Alternativas rejeitadas
- Permissões à medida por administrador: mais fácil de configurar mal.
- Restauro/descarregamento no painel: uma conta roubada levaria ou destruiria a base de dados.
- API a executar `pg_dump` ou a falar com o socket Docker: alarga o privilégio da API exposta à internet.
- Chave de IA da Vita com relé: contraria a ADR-039 e exige novo parecer jurídico.

## Consequências
Migração `0048_platform_admin.sql`; novos módulos `platform-settings`, `support`, `backups`; novo código de erro `SERVICE_DISABLED`; novo serviço no deploy. Gate de lançamento: a AIPD (M10) passa a cobrir as conversas de suporte (texto livre que pode conter dados de saúde).
