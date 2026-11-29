# Vita Family — Autenticação (Fase 13/14)

> **ATUALIZAÇÃO 2026-10-08 (ADR-014/ADR-015, decisão do proprietário):** a implementação é em **Node.js/TypeScript** (Clean Architecture); JWT com **`jose`** e *hashing* de palavra-passe com **`argon2`** (mesmos parâmetros de ADR-007), **sem Redis**, em **VPS própria** com Dokploy/Traefik (ADR-017), domínio `vitafamily.cassfrei.com`. Onde este documento diz NestJS, Prisma, Redis, BullMQ ou Jest, ler o equivalente de ADR-014/ADR-015; os parâmetros de segurança (TTLs, argon2id) não mudam.

> Estado: **v0.1 — decisões adotadas com a recomendação do assistente.** Racional em ADR-007.

## 1. Mecanismo
| Elemento | Especificação |
|---|---|
| Identificador | E-mail (único, normalizado em minúsculas). |
| Palavra-passe | **argon2id** (memória 64 MiB, 3 iterações, paralelismo 1), salt único por hash. Política: mín. **12 caracteres**, máx. 128, rejeitar palavras-passe comuns/vazadas (lista local); sem regras de composição. |
| Access token | JWT assinado (`kid` para rotação de chave), **15 minutos**; claims: `sub` (userId), `sid` (sessão), `iat`, `exp`. **Sem papéis no token**: papéis, família e estado são lidos da BD por pedido (cache ≤60 s para estado de conta). |
| Refresh token | Opaco, 256 bits aleatórios, **30 dias**, guardado **hasheado** (`sessions`), enviado em cookie `refresh_token`: `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`. **Rotativo**: cada `/auth/refresh` emite novo e invalida o anterior. Reutilização de um refresh já rodado ⇒ **revoga toda a cadeia** (`token_chain_id`). |
| Cliente | O access token fica **em memória** (nunca em `localStorage`). Ao reabrir a PWA, chama `/auth/refresh`. |
| CSRF | O refresh exige `X-Requested-With: vita` e `SameSite=Strict`; os restantes pedidos usam `Authorization: Bearer` (imunes a CSRF clássico). |
| Logout | Revoga a sessão e limpa o cookie. "Terminar todas as sessões" por mudança/recuperação de palavra-passe. |

## 2. Fluxos
- **Registo:** `POST /auth/register` ⇒ conta `PENDING_VERIFICATION` + e-mail de verificação com **código de 6 dígitos** de uso único, 24 h (ADR-018; procurado sempre em conjunto com o `email`, nunca globalmente, porque 10^6 valores não chegam para unicidade entre contas) ⇒ `POST /auth/verify-email` (`email` + `token`) ⇒ `ACTIVE`. Resposta sempre neutra (sem revelar se o e-mail existe).
- **Login:** só `ACTIVE`. Mensagem de erro genérica para credenciais inválidas. Conta `SUSPENDED` ⇒ recusado.
- **Recuperação:** `forgot` (neutro) ⇒ e-mail com código OTP de 6 dígitos (uso único, **1 h**, procurado só no âmbito do `email`, rate limit de tentativas) ⇒ `reset` (`email`+`token`+`newPassword`) ⇒ todas as sessões revogadas.
- **Termos (B6):** se `termsAcceptedVersion` ≠ versão atual ⇒ API devolve `TERMS_REACCEPTANCE_REQUIRED` exceto `POST /users/me/terms-acceptance`, exportação e eliminação da conta.
- **Convite de conta de dependente:** `register` com `invitationToken`; a data de nascimento vem do perfil; idade ≥13 (B3).
- **Convite de membro (UC-MEM-03, change control — decisão do proprietário):** `register` com `invitationToken` de um convite tipo `MEMBER` cria a conta E aceita automaticamente o convite no mesmo pedido, ligando-a ao `FamilyMember` do convite (perfil existente ou novo), sem exigir login + `POST /invitations/accept` manuais em separado. `email` tem de coincidir com o do convite (`INVITATION_EMAIL_MISMATCH` caso contrário); a idade mínima de autorregisto (18 anos, BR-ACC-02) continua a aplicar-se (é uma conta de adulto, não de acesso limitado).

## 3. Limites (rate limiting, NFR-SEC-05)
> **Armazenamento (ADR-038, OP-116):** os contadores vivem em **Redis**, partilhados entre réplicas e sobrevivem ao reinício da API; janela deslizante exata. Falha do Redis ⇒ **falha fechada** (`503 SERVICE_UNAVAILABLE`, `Retry-After: 5`) em login, registo, recuperação, verificação e refresh; o limite geral só degrada para memória local em `GET`/`HEAD`. Valores abaixo inalterados.

| Endpoint | Limite |
|---|---|
| `POST /auth/login` | 5 falhas / 15 min por (e-mail + IP), com atraso crescente; 20 / 15 min por IP. |
| `POST /auth/register` | 5 / 5 min por IP. |
| `POST /auth/password/forgot` e `/resend-verification` | 3 / hora por e-mail; 10 / hora por IP. |
| `POST /auth/refresh` | 30 / hora por sessão. |
| `POST /invitations/lookup` e `/accept` | 20 / hora por IP. |
| Geral (autenticado) | 300 pedidos / minuto por utilizador. |
| Uploads | 20 / hora por utilizador. |
| Exportações | 3 / dia por utilizador. |

Contadores em memória (processo único da API, ADR-014); falha/reinício ⇒ falha **fechada** nos endpoints de autenticação (recusa) e aberta com limite local nos restantes `[PROPOSTO]`.

## 4. O que a autenticação **não** inclui no MVP
Autenticação multifator (MFA) · login social · SSO · passkeys. `[NEEDS DECISION futura]` — **recomendação:** MFA opcional por TOTP é a primeira evolução de segurança (dados de saúde); não entra no MVP por não estar no âmbito aprovado.

## 5. Portal do profissional (MK1, ADR-037, BR-MKT-13/14/29)
Mecanismo **igual** ao de `User` e do portal da clínica (§1–§3), em **espaço de identidade separado** (`professional_accounts`, `professional_auth_tokens`, `professional_sessions`):
| Elemento | Especificação |
|---|---|
| Registo | **Auto-registo público** `POST /professional-portal/auth/register` (e-mail, palavra-passe, `termsVersion`); resposta neutra 202; código de verificação de 6 dígitos, 24 h, de uso único, só em conjunto com o e-mail (ADR-018). Sem idade mínima nem data de nascimento (a identidade é validada pelo admin com a credencial `IDENTITY`). |
| Login | Só `ACTIVE` (e-mail verificado; antes disso `EMAIL_NOT_VERIFIED` depois da palavra-passe certa). `SUSPENDED`/`REJECTED` (estado de **validação**, não da conta) entram em só leitura (OP-59). Palavra-passe argon2id, mín. 12 caracteres (§1). |
| Tokens | Access JWT 15 min com claims `professionalAccountId`, `professionalId`, `sid`, `iat`, `exp` (**nunca** `userId`/`clinicAccountId`; **sem** estado de validação no token: lido da BD por pedido); `kid` e chaves como §1 (mesma chave com `aud` distinto ou chave própria: OP-73, como já acontece com o portal da clínica, ADR-020). Refresh opaco, 30 dias, rotativo, cadeia revogada na reutilização, em `professional_sessions`; cookie `professional_refresh_token` (`HttpOnly; Secure; SameSite=Strict; Path=/api/v1/professional-portal/auth`); `X-Requested-With: vita` no refresh. O token só é aceite em `/professional-portal/*`; tokens de User e de ClinicAccount ⇒ `401` aí, e o de profissional ⇒ `401` nas restantes rotas. |
| Recuperação | `forgot` neutro → código OTP de 6 dígitos (1 h, uso único) → `reset` revoga **todas** as sessões. |
| Limites | `POST /professional-portal/auth/login`: 5 falhas / 15 min por (e-mail + IP), 20 / 15 min por IP · `register`: 5 / 5 min por IP · `password/forgot` e `resend-verification`: 3 / hora por e-mail, 10 / hora por IP · `refresh`: 30 / hora por sessão · uploads de credenciais: 20 / hora por conta · geral autenticado: 300 / min por conta. Falha fechada nos endpoints de autenticação, como §3. |
| Fora do MVP | Como §4 (MFA, login social, SSO). MFA opcional por TOTP é a primeira evolução, **especialmente** para contas de profissional (documentos de identificação). |

## Administrador da plataforma (ADR-041, BR-ADM-18)

- Identidade: linha de `users` com `platform_role = PLATFORM_ADMIN`; independente da conta de família com o mesmo e-mail.
- Rotas: `POST /admin-portal/auth/{login,refresh,logout,password/forgot,password/reset,password/change}`. Cookie `admin_refresh_token` (`HttpOnly; Secure; SameSite=Strict; Path=/api/v1/admin-portal/auth`), rotativo e com revogação de cadeia como em §1; `X-Requested-With: vita` no refresh.
- Access token igual ao de família (`sub`, `sid`); o tipo é lido da BD por pedido. Cada lado recusa contas e sessões do outro.
- Contadores de tentativas próprios (sujeito prefixado), com os mesmos limites de §3: falhar num tipo de conta não bloqueia o outro.
- Convite: ligação `…/backoffice/definir-palavra-passe#email=…&codigo=…` com código opaco de 256 bits, uso único, **48 h**; recuperação: o mesmo, **1 h**. O código vai no fragmento (não chega ao servidor web nem a registos). `password/reset` define a palavra-passe, revoga sessões e, num convite, ativa a conta. Pedido de recuperação com resposta sempre igual.
- Sem aceitação de termos (B6) para administradores.
