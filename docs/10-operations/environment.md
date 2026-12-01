# Vita Family — Ambientes e configuração (Fase 16)

> **ATUALIZAÇÃO 2026-10-08 (ADR-014/ADR-015, decisão do proprietário):** a implementação é em **Node.js/TypeScript** (Clean Architecture), Kysely+`pg` e runner de migrações próprio (sem Prisma), pg-boss, **sem Redis para filas** (Redis só nos limitadores de taxa, ADR-038), em **VPS própria** com Caddy, domínio `vitafamily.cassfrei.com`. Onde este documento diz NestJS, Prisma, Redis, BullMQ ou Jest, ler o equivalente de ADR-014/ADR-015.

> Estado: **v0.1**. Valores concretos de fornecedor/domínio ficam por decidir **operacionalmente** no M0/M10 (não alteram a especificação).

## 1. Ambientes
| Ambiente | Finalidade | Dados | Serviços |
|---|---|---|---|
| **local** | Desenvolvimento | sintéticos (seed) | Docker Compose: postgres, minio, clamav, mailhog; `api`/`worker` em Node no host |
| **test** (CI) | Testes automáticos | sintéticos, efémeros | testcontainers / Compose |
| **staging** | Validação pré-release, ensaio de migrações e restauros | **sintéticos**, nunca reais | réplica de produção, sem dados reais |
| **production** | Utilizadores reais | reais | UE; ver `infrastructure.md` |

Regra: **dados reais só em produção** (NFR-OPS-04). Ferramentas de suporte/depuração nunca copiam produção.

## 2. Configuração por variáveis de ambiente
(Nomes; valores nunca no repositório. Validadas no arranque: falha rápida se faltar algo.)

| Grupo | Variáveis |
|---|---|
| Aplicação | `NODE_ENV`, `PORT`, `APP_BASE_URL`, `PWA_ORIGIN` (CORS), `LOG_LEVEL`, `TERMS_VERSION` |
| Base de dados | `DATABASE_URL` (papel da app), `DATABASE_MAINTENANCE_URL` (papel de manutenção: anonimização/purga de auditoria) |
| Armazenamento | `S3_ENDPOINT`, `S3_USE_SSL` (M5: já existia em `deploy/.env.example`, em falta aqui), `S3_REGION`, `S3_BUCKET_DOCUMENTS`, `S3_BUCKET_EXPORTS`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` |
| Antivírus | `CLAMAV_HOST`, `CLAMAV_PORT` |
| Autenticação | `JWT_SIGNING_KEYS` (lista com `kid`), `JWT_ACCESS_TTL=15m`, `REFRESH_TTL=30d`, `COOKIE_DOMAIN` |
| E-mail | `SMTP_URL`, `MAIL_FROM` |
| Web Push | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` |
| Redis / limitadores (ADR-038) | `REDIS_URL` (`redis://:<password>@redis:6379/0`; obrigatória em produção), `REDIS_PASSWORD` (só do serviço `redis`; segredo do Dokploy), `REDIS_COMMAND_TIMEOUT_MS=200`, `REDIS_CONNECT_TIMEOUT_MS=1000`, `RATE_LIMIT_KEY_PREFIX` (default `vita:<NODE_ENV>`), `RATE_LIMIT_KEY_SECRET` (≥ 32 bytes, distinto por ambiente; HMAC dos sujeitos e-mail/IP nas chaves), `RATE_LIMIT_BACKEND=redis\|memory` (default `redis`; `memory` **recusado no arranque em staging e produção**; em ambos `REDIS_URL` e `RATE_LIMIT_KEY_SECRET` são obrigatórios). Dados efémeros: sem backup. |
| Limites | `UPLOAD_MAX_BYTES=10485760`, `FAMILY_STORAGE_QUOTA_BYTES=104857600` |
| Ordem dos Médicos (ADR-042) | `ORMED_REGISTRY_URL` (opcional; omissão `https://ordemdosmedicos.ao/api`): consulta pública usada na validação automática do profissional |
| Portal da clínica (M14 P) | `CLINIC_LINK_CODE_SECRET` (segredo do HMAC dos códigos de ligação, BR-CLN-20; distinto por ambiente; rodá-lo invalida os códigos ativos, que duram só 10 min) |
| Rede / proxies | `TRUST_PROXY` (default `1`): nº de saltos de proxy confiáveis (inteiro ≥ 0) **ou** lista de IP/CIDR separada por vírgulas; qualquer outro valor (ex. `true`) falha no arranque. Determina `req.ip` (rate limits e auditoria). **Produção: `2`** (Traefik → nginx do `web` → `api`, ADR-017/019); `3` se houver CDN à frente. Ver `deployment.md` §4. |
| Receita digital (MK4, BR-MKT-79) | `DIGITAL_PRESCRIPTION_ENABLED` (`false` por omissão; lida no arranque, reiniciar a API para mudar; **nunca ligar sem o parecer jurídico**, OP-61/OP-125) |
| Backups (ADR-040, `deployment.md` §5.1) | `BACKUP_ENCRYPTION_PASSPHRASE` (≥ 20 caracteres; só o serviço `backup` a usa; guardar fora da VPS), `BACKUP_DIR` (omissão `/var/backups/vitafamily/postgres`). Horário e retenção definem-se no painel. |
| Observabilidade | `METRICS_ENABLED`, `SENTRY_DSN` (opcional; com redação de dados) |

## 3. Segredos
- Gerados por ambiente, distintos entre ambientes, rotação documentada (chave JWT com `kid`, VAPID, S3, SMTP).
- Injetados pelo orquestrador/gestor de segredos; `.env` só em local e fora do Git (`.env.example` sem valores reais).
- Acesso a segredos de produção: mínimo de pessoas, auditado.

## 4. Bootstrap
- Migrações: `pnpm migrate` (runner próprio aplica `db/migrations/*.sql` numa transação, com tabela de controlo).
- Primeiro **Platform Admin** (ADR-041): comando CLI explícito e auditado `create-platform-admin <email> [nome]`; sem conta admin por defeito. Cria (ou recupera) a conta de administrador, independente de qualquer conta de família com o mesmo e-mail, e escreve no terminal a ligação para definir a palavra-passe (também enviada por e-mail se o SMTP estiver configurado). Numa conta `SUPER_ADMIN` já ativa emite só uma ligação de recuperação (a palavra-passe atual continua válida). Ação `ADMIN_PLATFORM_ADMIN_CREATE`, ator SYSTEM. Produção: `docker exec api node apps/api/dist/src/main/create-platform-admin.js <email> "<nome>"`. Entrar em `/backoffice`.
- Clínicas parceiras: criadas pelo Platform Admin pela API.
- Cópia de dados de produção para outros ambientes: **proibida**.
