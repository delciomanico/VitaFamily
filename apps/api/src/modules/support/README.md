# `support` (ADR-040)

Conversas de apoio, avisos e a *outbox* de push/e-mail. Regras `BR-SUP-*`; tabelas em `schema.md` §16.

Pedido típico: `interface/admin-router.ts` → `application/admin-support.ts` → `infrastructure/repo.ts`. A mensagem fica gravada com uma linha em
`user_notices`; o job `support.deliver-notices` (`application/delivery.ts`) envia-a pela porta `NoticeSender`, implementada por `notifications`.
Utilizadores e famílias entram por portas ligadas em `main/{api,worker}.ts`.
