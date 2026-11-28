# Serviço `backup` (ADR-040, deployment.md §5.1): cliente do PostgreSQL + openssl + o agente. Sem porta, sem socket Docker.
FROM postgres:16-alpine
RUN apk add --no-cache openssl
COPY agent.sh /usr/local/bin/backup-agent
RUN chmod 0755 /usr/local/bin/backup-agent
# O ENTRYPOINT da imagem base arranca um servidor Postgres: aqui corre só o agente.
ENTRYPOINT ["/usr/local/bin/backup-agent"]
