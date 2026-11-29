// ADR-041 (BR-ADM-11/18): ligação para o administrador definir a palavra-passe — convite (48 h) ou recuperação (1 h). O código é opaco
// de 256 bits (não os 6 dígitos das contas de família: é a conta com mais poder) e vai no fragmento da ligação, que o navegador não
// envia ao servidor. Reutiliza `auth_tokens` (`PASSWORD_RESET`); um novo pedido invalida o anterior.
import type { Clock } from "../../../platform/clock/index.js";
import { DomainError } from "../../../platform/errors/index.js";
import { newId } from "../../../platform/ids/index.js";
import type { Logger } from "../../../platform/logger/index.js";
import { hashPassword } from "../domain/password.js";
import { generateOpaqueToken, hashOpaqueToken } from "../domain/token.js";
import type { AuthDeps, AuthTokenRepository, Mailer, RequestContext, SessionRepository } from "./ports.js";
import { trySendMail } from "./send-mail.js";

export const ADMIN_INVITE_TTL_MS = 48 * 60 * 60 * 1000;
export const ADMIN_RESET_TTL_MS = 60 * 60 * 1000;

const PER_EMAIL_RULE = { max: 3, windowMs: 60 * 60 * 1000 };
const PER_IP_RULE = { max: 10, windowMs: 60 * 60 * 1000 };

export interface AdminRecoveryDeps<Trx> {
  authTokenRepo: AuthTokenRepository<Trx>;
  sessionRepo: SessionRepository<Trx>;
  setPasswordHash: (trx: Trx, userId: string, passwordHash: string) => Promise<void>;
  mailer: Mailer;
  logger: Logger;
  clock: Clock;
  appBaseUrl: string;
}

export interface AdminAccessLink {
  code: string;
  link: string;
}

async function issueLink<Trx>(deps: AdminRecoveryDeps<Trx>, trx: Trx, user: { id: string; email: string }, kind: "INVITE" | "RESET"): Promise<AdminAccessLink> {
  const now = deps.clock.now();
  await deps.authTokenRepo.invalidateAllForUser(trx, user.id, "PASSWORD_RESET", now);
  const code = generateOpaqueToken();
  await deps.authTokenRepo.insert(trx, {
    id: newId(),
    userId: user.id,
    type: "PASSWORD_RESET",
    tokenHash: hashOpaqueToken(code),
    expiresAt: new Date(now.getTime() + (kind === "INVITE" ? ADMIN_INVITE_TTL_MS : ADMIN_RESET_TTL_MS)),
    createdAt: now,
  });
  const link = `${deps.appBaseUrl.replace(/\/+$/, "")}/backoffice/definir-palavra-passe#email=${encodeURIComponent(user.email)}&codigo=${code}`;
  await trySendMail(deps.mailer, deps.logger, {
    to: user.email,
    subject: kind === "INVITE" ? "Convite para o backoffice — Vita Family" : "Recuperação de palavra-passe do backoffice — Vita Family",
    text:
      kind === "INVITE"
        ? `Foi convidado para administrar a Vita Family. Defina a sua palavra-passe (válido 48 horas, uma só vez): ${link}\n\nEsta conta é só de administração: não altera nenhuma conta de família ou de profissional que tenha com este e-mail.`
        : `Para definir uma nova palavra-passe do backoffice (válido 1 hora, uma só vez): ${link}\n\nSe não pediu esta recuperação, ignore este e-mail.`,
  });
  return { code, link };
}

export function createAdminAccessIssuer<Trx>(deps: AdminRecoveryDeps<Trx>) {
  return {
    /** Convite (ou novo convite): a palavra-passe anterior deixa de servir e as sessões terminam. */
    async invite(trx: Trx, user: { id: string; email: string }): Promise<AdminAccessLink> {
      await deps.setPasswordHash(trx, user.id, await hashPassword(generateOpaqueToken()));
      await deps.sessionRepo.revokeAllForUser(trx, user.id, deps.clock.now());
      return issueLink(deps, trx, user, "INVITE");
    },
    /** Recuperação: não mexe na palavra-passe nem nas sessões enquanto a ligação não for usada. */
    reset(trx: Trx, user: { id: string; email: string }): Promise<AdminAccessLink> {
      return issueLink(deps, trx, user, "RESET");
    },
  };
}

export type AdminAccessIssuer<Trx> = ReturnType<typeof createAdminAccessIssuer<Trx>>;

/** `POST /admin-portal/auth/password/forgot`: resposta sempre igual. `deps.usersPort.byEmail` só vê administradores com acesso. */
export function createAdminForgotPasswordUseCase<Trx>(deps: AuthDeps<Trx>, issuer: AdminAccessIssuer<Trx>) {
  return async function adminForgotPassword(email: string, context: RequestContext): Promise<void> {
    const normalizedEmail = email.trim().toLowerCase();
    const byEmail = await deps.rateLimiter.consume({ rule: "forgot-password-email", subject: normalizedEmail, pii: true }, PER_EMAIL_RULE);
    const byIp = await deps.rateLimiter.consume({ rule: "forgot-password-ip", subject: context.ip ?? "unknown", pii: true }, PER_IP_RULE);
    if (!byEmail.allowed || !byIp.allowed) {
      throw new DomainError("RATE_LIMITED", { retryAfterMs: Math.max(byEmail.retryAfterMs, byIp.retryAfterMs) });
    }
    await deps.withTransaction(async (trx) => {
      const user = await deps.usersPort.byEmail(trx, normalizedEmail);
      if (!user || user.status === "SUSPENDED") return;
      // Convite por aceitar: reenviar o convite (48 h) em vez de uma recuperação.
      if (user.status === "PENDING_VERIFICATION") await issuer.invite(trx, user);
      else await issuer.reset(trx, user);
    });
  };
}
