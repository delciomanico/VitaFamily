# `backups` (ADR-040)

Pedido, horário e estado (`BR-ADM-30..34`). A API só escreve `backup_runs`/`backup_settings`; quem executa é o serviço `backup`
(`deploy/backup/agent.sh`), que escreve nas mesmas tabelas por SQL — mudar o esquema obriga a mudar o agente.
