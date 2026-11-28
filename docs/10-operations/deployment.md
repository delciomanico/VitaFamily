# Vita Family — Deploy (Fase 16)

> **ATUALIZAÇÃO 2026-10-08 (ADR-014/ADR-015, decisão do proprietário):** a implementação é em **Node.js/TypeScript** (Clean Architecture), com Kysely+`pg` e runner de migrações próprio (sem Prisma), pg-boss, **sem Redis para filas** (Redis só nos limitadores de taxa, ADR-038), em **VPS própria** com Dokploy/Traefik (ADR-017), domínio `vitafamily.cassfrei.com`. Onde este documento diz NestJS, Prisma, Redis, BullMQ, Jest ou Go, ler o equivalente de ADR-014/ADR-015.

> Estado: **v0.1**.

## 1. Artefactos
- **Imagem Docker única** (api e worker partilham-na; muda o comando): multi-stage, utilizador não-root, imagem base mínima fixada por *digest*, sem *devDependencies*, sem segredos.
- **Compose** em desenvolvimento e staging; em produção, orquestração simples (Compose em host ou serviço de contentores gerido na UE) `[escolha operacional TBD]`.

## 2. Pipeline CI/CD
```text
PR → lint + tipos → unitários → integração (Testcontainers) → API/contrato →
     segurança (SCA, secrets, suite de isolamento) → verificação de arquitetura e drift de migrações → build da imagem
merge em main → publicar imagem (tag = commit) → deploy automático em staging → E2E de cenário
release (tag) → aprovação manual → deploy em produção
```
**Implementado** (`.github/workflows/ci.yml`, GitHub Actions): `pnpm gen` → lint (`eslint`) → testes
(unitários + integração com testcontainers, mesmo comando do `make test`) → build (`tsc`), para
`api` e `web`; e um build de verificação das duas imagens Docker de produção (sem publicar). O
deploy em si continua a ser o Dokploy a construir a partir do repositório (§3).

**Portão de deploy (`.github/workflows/promote-deploy.yml`):** o Dokploy está configurado para
vigiar o branch **`deploy`**, nunca `main` diretamente — cada push a `main` só chega a `deploy`
(e por isso só dispara o build do Dokploy) depois do workflow CI terminar com sucesso nesse commit.
O avanço é um `git push` fast-forward simples; se `main` for reescrito (rebase/force-push), o push
falha em segurança em vez de divergir silenciosamente. Corrige a falha observada em 2026-10-13: o
Dokploy construía a partir de `main` em paralelo ao CI, por isso um `pnpm-lock.yaml` desalinhado
(detetável pelo CI) só foi apanhado depois de já ter rebentado o build em produção.

**Pendente** (fora deste change): SCA/scan de segredos, suite de isolamento/autorização dedicada em
CI, verificação de arquitetura/drift de migrações como passo isolado, publicação de imagem
versionada.

## 3. Passos de deploy em produção
1. Verificar backup recente e restauro testado (§ `monitoring.md`).
2. `prisma migrate deploy` (migração **compatível com a versão anterior**: expand/contract, `migrations.md`).
3. Arrancar nova versão do **worker** e da **api**; *health/readiness* verdes.
4. Smoke tests (login, criar membro, confirmar toma em conta de teste dedicada, `GET /health/ready`).
5. Monitorizar 30 min (erros, latência, fila de notificações).
6. **Rollback:** reverter imagem; migrações são compatíveis para trás; se uma migração destrutiva falhar, restaurar backup (RTO ≤ 8 h).

Disponibilidade-alvo 99,5 %/mês permite janelas curtas de manutenção; deploys normais não devem exigir indisponibilidade (API stateless; worker reinicia sem perder trabalho porque o estado está na BD).

## 4. TLS e rede
> **ADR-017:** o deploy é feito com **Dokploy**; o proxy é o Traefik do Dokploy, que trata do domínio `vitafamily.cassfrei.com`, dos certificados e das portas. Frontend: `deploy/docker-compose.web.prod.yml` (ver `apps/web/README.md`).

Proxy reverso termina TLS (certificados automáticos), HSTS, redirecionamento HTTP→HTTPS, limite de corpo (≤ 11 MB no caminho de upload; 1 MB nos restantes). Postgres, Redis, storage e ClamAV em rede interna sem portas públicas.

> **Nota (2026-11-12) — cadeia de proxies e `TRUST_PROXY`:** a cadeia é Traefik → nginx do `web` → `api`; em produção definir `TRUST_PROXY=2` (3 com CDN). **Passo de verificação na VPS após o deploy:** `curl -s https://vitafamily.cassfrei.com/api/v1/health -H 'X-Forwarded-For: 9.9.9.9'` e confirmar (nos logs/auditoria de pedido) que `req.ip` **nunca** é `9.9.9.9`; se aparecer o IP do gateway Docker em vez do IP do cliente, o nº de saltos está errado ou o nginx não reencaminha `X-Forwarded-For` — tratar à parte, sem subir o valor às cegas.

## 5. Backups e restauro (N10)
**Redis (ADR-038): fora de âmbito** — só contadores efémeros de rate limit (`--save ""`, sem volume); não entra em `backup-postgres.sh` nem no ensaio de restauro. Serviço `redis` no `deploy/docker-compose.api.prod.yml` (Dokploy, ADR-017): rede interna, **sem porta publicada nem domínio**, `requirepass` (`REDIS_PASSWORD` em segredo do Dokploy); a `api` e o `worker` só arrancam com `redis` saudável. Ordem do deploy: `redis` → `postgres` → migrações → `api`/`worker`.

Scripts na VPS (cron, fora dos contentores): `deploy/scripts/backup-postgres.sh` (dump diário
`pg_dump --format=custom`, encriptado com `openssl`/`BACKUP_ENCRYPTION_PASSPHRASE`, retenção
`BACKUP_RETENTION_DAYS` aplicada no próprio script) e `deploy/scripts/restore-postgres.sh` (para
o ensaio trimestral/pré-release e para uma recuperação real). Cobrem só o PostgreSQL; a cópia para
segundo *bucket* de objetos (linha "Objetos" abaixo) é configuração do fornecedor S3/MinIO
`[procedimento operacional, ainda por escrever]`, não um script deste repositório.

| Item | Política |
|---|---|
| PostgreSQL | Backup completo diário + arquivo de WAL (restauro a ponto no tempo opcional); retenção **30 dias**; **RPO ≤ 24 h** (melhorável com WAL). Encriptado, na UE. |
| Objetos (documentos, exportações) | Versionamento + cópia para segundo *bucket* na UE; retenção alinhada a 30 dias para versões apagadas. |
| Redis | Sem backup obrigatório (não é fonte de verdade). |
| Restauro | Ensaiado em staging **trimestralmente** e antes de cada release maior; **RTO ≤ 8 h**; procedimento escrito. |
| Apagamento (N6) | Dados eliminados desaparecem dos backups por expiração em ≤30 dias; **não** se restaura um backup para recuperar dados apagados a pedido do titular sem reaplicar os apagamentos (registo de apagamentos a reaplicar `[procedimento operacional]`). |

### 5.1 Serviço `backup` (ADR-040)
O compose de produção da API inclui o serviço `backup` (`deploy/backup/`): sem porta, sem socket Docker, lê pedidos e horário em `backup_runs`/`backup_settings`, escreve `vitafamily-postgres-<UTC>.dump.enc` em `BACKUP_DIR` (omissão `/var/backups/vitafamily/postgres`, montado do anfitrião) no mesmo formato do script, pelo que `restore-postgres.sh` restaura qualquer um dos dois. Variáveis (segredos no Dokploy): `BACKUP_ENCRYPTION_PASSPHRASE` (≥ 20 caracteres; **guardar fora da VPS** — sem ela os backups não se recuperam) e `BACKUP_DIR`. Sem frase-chave o serviço corre e os pedidos terminam `NOT_CONFIGURED`.
**Com o serviço ativo, retirar o `cron` de `backup-postgres.sh`** (senão há dois backups e só um aparece no painel). O restauro continua manual no servidor (os ficheiros do serviço pertencem a `root` com modo `0600`: correr `restore-postgres.sh` com `sudo`). Pendente: ficheiros do MinIO (OP-145) e cópia fora da VPS (OP-150).

## 6. Gestão de alterações
Mudanças de infraestrutura e de configuração seguem o mesmo controlo de alterações; alterações a decisões documentadas exigem ADR.
