#!/bin/sh
# Agente de backups (ADR-040, BR-ADM-30..34). Lê pedidos e horário em `backup_runs`/`backup_settings`, faz `pg_dump | openssl` no mesmo
# formato de deploy/scripts/backup-postgres.sh (restaura-se com restore-postgres.sh), aplica a retenção e regista o resultado.
# Variáveis: PGHOST, PGUSER, PGPASSWORD, PGDATABASE (libpq); BACKUP_ENCRYPTION_PASSPHRASE (≥ 20 caracteres; sem ela os pedidos terminam
# NOT_CONFIGURED — nunca se grava em claro); BACKUP_DIR (omissão /backups); BACKUP_POLL_SECONDS (omissão 30).
# Toda a remoção usa `${VAR:?}`: variável vazia aborta em vez de apagar fora da pasta dos backups.
set -eu
set -o pipefail
umask 077
# Sendo o processo 1 do contentor, sem isto o `docker stop` esperava o tempo limite e matava-o.
trap 'exit 0' TERM INT

BACKUP_DIR="${BACKUP_DIR:-/backups}"
POLL="${BACKUP_POLL_SECONDS:-30}"
PASSPHRASE="${BACKUP_ENCRYPTION_PASSPHRASE:-}"
export BACKUP_ENCRYPTION_PASSPHRASE="$PASSPHRASE"

if [ "${#PASSPHRASE}" -ge 20 ]; then CONFIGURED=true; else CONFIGURED=false; fi

log() { echo "[backup-agent] $(date -u +%Y-%m-%dT%H:%M:%SZ) $*"; }

# SQL pela entrada padrão (as variáveis `:'nome'` do psql só são substituídas assim, já com as aspas certas).
sql() { psql -X -q -t -A -F '|' -v ON_ERROR_STOP=1 "$@"; }

heartbeat() {
  sql -v configured="$CONFIGURED" <<'SQL'
UPDATE backup_settings SET agent_seen_at = now(), agent_configured = :'configured'::boolean;
SQL
}

# Um pedido agendado por dia (UTC), a partir da hora escolhida. Se o serviço esteve parado, recupera no próprio dia.
schedule_due() {
  sql <<'SQL'
INSERT INTO backup_runs (trigger, status)
SELECT 'SCHEDULED', 'REQUESTED' FROM backup_settings s
WHERE s.enabled
  AND extract(hour FROM now() AT TIME ZONE 'UTC') >= s.hour_utc
  AND NOT EXISTS (
    SELECT 1 FROM backup_runs r
    WHERE r.trigger = 'SCHEDULED' AND r.requested_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
  )
ON CONFLICT DO NOTHING;
SQL
}

claim() {
  sql <<'SQL'
UPDATE backup_runs SET status = 'RUNNING', started_at = now()
WHERE id = (SELECT id FROM backup_runs WHERE status = 'REQUESTED' ORDER BY requested_at LIMIT 1 FOR UPDATE SKIP LOCKED)
RETURNING id;
SQL
}

fail_run() {
  sql -v id="$1" -v code="$2" <<'SQL'
UPDATE backup_runs SET status = 'FAILED', finished_at = now(), error_code = :'code' WHERE id = :'id'::uuid;
SQL
}

run_backup() {
  id="$1"
  if [ "$CONFIGURED" != true ]; then
    log "pedido $id recusado: BACKUP_ENCRYPTION_PASSPHRASE em falta ou curta"
    fail_run "$id" NOT_CONFIGURED
    return 0
  fi
  name="vitafamily-postgres-$(date -u +%Y%m%dT%H%M%SZ).dump.enc"
  partial="${BACKUP_DIR:?}/${name:?}.partial"
  log "a iniciar $name"
  (
    pg_dump --format=custom | openssl enc -aes-256-cbc -pbkdf2 -pass env:BACKUP_ENCRYPTION_PASSPHRASE -out "$partial"
  ) &
  dump=$!
  # Sinal de vida enquanto o dump corre.
  beats=0
  while kill -0 "$dump" 2>/dev/null; do
    sleep 1
    beats=$((beats + 1))
    if [ "$beats" -ge 30 ]; then
      beats=0
      heartbeat || true
    fi
  done
  if wait "$dump" && [ -s "$partial" ]; then
    mv "$partial" "${BACKUP_DIR:?}/${name:?}"
    size="$(stat -c %s "$BACKUP_DIR/$name")"
    digest="$(sha256sum "$BACKUP_DIR/$name" | cut -d ' ' -f 1)"
    sql -v id="$id" -v name="$name" -v size="$size" -v digest="$digest" <<'SQL'
UPDATE backup_runs SET status = 'SUCCEEDED', finished_at = now(), file_name = :'name', size_bytes = :'size'::bigint, sha256 = :'digest'
WHERE id = :'id'::uuid;
SQL
    date -u +%Y-%m-%dT%H:%M:%SZ > "$BACKUP_DIR/last-success.txt"
    log "ok: $name ($size bytes)"
  else
    rm -f -- "${partial:?}"
    log "falhou: $name"
    fail_run "$id" DUMP_FAILED
  fi
}

# Retenção: apaga os ficheiros fora do prazo, nunca o backup válido mais recente (BR-ADM-32). Só os que este serviço registou.
apply_retention() {
  sql <<'SQL' | while IFS='|' read -r id name; do
SELECT r.id, r.file_name FROM backup_runs r, backup_settings s
WHERE r.status = 'SUCCEEDED' AND r.file_removed_at IS NULL
  AND r.finished_at < now() - make_interval(days => s.retention_days)
  AND r.id <> (SELECT id FROM backup_runs WHERE status = 'SUCCEEDED' AND file_removed_at IS NULL ORDER BY finished_at DESC LIMIT 1);
SQL
    # O nome vem da BD: só se aceita um nome simples (sem diretórios) com o padrão dos backups.
    case "$name" in
      */*) continue ;;
      vitafamily-postgres-*.dump.enc) ;;
      *) continue ;;
    esac
    rm -f -- "${BACKUP_DIR:?}/${name:?}"
    sql -v id="$id" <<'SQL'
UPDATE backup_runs SET file_removed_at = now() WHERE id = :'id'::uuid;
SQL
    log "retenção: $name apagado"
  done
}

mkdir -p "$BACKUP_DIR"

# Espera pelo esquema (a API aplica as migrações no arranque).
until sql -c 'SELECT 1 FROM backup_settings' >/dev/null 2>&1; do
  log "à espera da base de dados e da migração 0048"
  sleep 5
done

# Um só agente: o que ficou a correr foi interrompido por um reinício.
sql <<'SQL'
UPDATE backup_runs SET status = 'FAILED', finished_at = now(), error_code = 'INTERRUPTED' WHERE status = 'RUNNING';
SQL
rm -f -- "${BACKUP_DIR:?}"/vitafamily-postgres-*.dump.enc.partial
log "ativo (configurado: $CONFIGURED, intervalo: ${POLL}s)"

while true; do
  heartbeat || log "sem ligação à base de dados"
  schedule_due || true
  id="$(claim || true)"
  if [ -n "$id" ]; then run_backup "$id" || log "erro ao registar o pedido $id"; fi
  apply_retention || log "retenção falhou"
  # Em segundo plano: o sinal de paragem é atendido de imediato.
  sleep "$POLL" &
  wait $!
done
