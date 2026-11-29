# ADR-041 — Uma conta por tipo: família, profissional e administrador

- **Estado:** ACEITE (2026-11-29, decisão do proprietário: «contas admin, família e profissionais com login diferente, sem os dados de um interferirem no outro, com uma conta registada para cada tarefa» + quiz de 3 decisões).
- **Emenda:** ADR-040 §1 (criação de administradores). Não altera ADR-020/ADR-037 (clínica e profissional já eram identidades separadas).

## Contexto
Profissional (`professional_accounts`) e clínica (`clinic_accounts`) já tinham contas, palavras-passe e sessões próprias. O administrador era uma conta de família promovida: mesmo login, mesma sessão no navegador, e o mesmo e-mail não podia servir as duas coisas.

## Decisões
1. **Mesmo e-mail, uma conta por tipo** (decidido). A mesma pessoa pode ter uma conta de família, uma de profissional e uma de administrador com o mesmo e-mail, cada uma com palavra-passe, sessões e dados próprios. Recuperar ou mudar a palavra-passe de uma não afeta as outras.
2. **Administrador criado por convite** (decidido). O Super admin indica nome, e-mail e papel; a pessoa recebe por e-mail uma ligação com um código de uso único (48 h) e define a própria palavra-passe. Deixa de se promover contas de família (revoga BR-ADM-12).
3. **Ecrãs inalterados** (decidido): `/entrar` (separadores Família e Profissional) e `/backoffice` (administrador).

## Desenho
- A conta de administrador é uma linha de `users` com `platform_role = PLATFORM_ADMIN`; a de família tem `NONE`. O tipo **nunca muda**. Unicidade passa de `(email)` a `(email, platform_role)`.
- Autenticação própria em `/admin-portal/auth/*`, com cookie `admin_refresh_token` (caminho `/api/v1/admin-portal/auth`) e contadores de tentativas separados. `/auth/*` só vê contas de família; `/admin-portal/auth/*` só contas de administrador com papel.
- Um token só serve o seu lado: conta de administrador em rota fora de `/admin/*` e `/admin-portal/*` ⇒ `401` (como um token de clínica ou de profissional); conta de família nessas rotas ⇒ `403`. A sessão (refresh) de um lado é recusada no outro.
- Retirar o acesso: `admin_role = NULL` (a conta fica inerte, nunca vira conta de família), sessões revogadas. Novo convite reativa-a, com nova palavra-passe.
- `/admin/users*` lista e gere só contas de família.
- A CLI `create-platform-admin <email> [nome]` cria ou recupera o Super admin e escreve a ligação no terminal (funciona sem e-mail configurado).
- Migração `0049`: administradores existentes **sem família** mantêm conta e palavra-passe e passam a entrar só em `/backoffice`; quem tinha **família** fica com a conta de família intacta e ganha uma cópia de administrador (mesmo e-mail e palavra-passe). As sessões de contas de administrador são terminadas.
- Aceitação de novos termos (B6) não se aplica a contas de administrador. `birth_date` de uma conta criada por convite é um valor fixo sem significado (`1900-01-01`), nunca usado.

## Alternativas rejeitadas
- Tabela `admin_accounts` à parte (como a dos profissionais): obrigava a mudar as referências a `users` em definições, suporte, backups, moderação e auditoria, sem isolamento adicional relevante.
- E-mails obrigatoriamente diferentes entre tipos; palavra-passe provisória; registo público com aprovação (recusadas no quiz).

## Consequências
Quem administra e usa a app tem duas palavras-passe. A eliminação de uma conta de família não toca na de administrador (nem o contrário). Uma regra de autorização nova em `/admin-portal/*`; quem criar rotas autenticadas para administradores tem de as pôr sob estes prefixos.
