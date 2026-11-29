// Raiz do módulo `auth` (ADR-015/conventions.md §1): única API pública importável pelo composition
// root (`main/api.ts`) — regista as rotas de `/auth/*` e liga a autenticação ao `createApp` de
// `platform/http` (CLAUDE.md M1 §4).
import type { RateLimiter, RateLimitKey } from "../../platform/rate-limit/async.js";
import type { Router } from "express";
import type { SecurityHandlers } from "express-openapi-validator/dist/framework/types.js";
import type { Kysely } from "kysely";
import type { Clock } from "../../platform/clock/index.js";
import type { Database } from "../../platform/db/index.js";
import { withTransaction } from "../../platform/db/index.js";
import type { Logger } from "../../platform/logger/index.js";
import type { AuditModule } from "../audit/index.js";
import type { FamiliesModule } from "../families/index.js";
import type { UsersModule } from "../users/index.js";
import { createGetSessionStatsUseCase, createResetUserAccessUseCase, createRevokeAllSessionsUseCase } from "./application/admin-access.js";
import { createAdminAccessIssuer, createAdminForgotPasswordUseCase, type AdminAccessIssuer, type AdminRecoveryDeps } from "./application/admin-recovery.js";
import { createChangePasswordUseCase } from "./application/change-password.js";
import { createForgotPasswordUseCase } from "./application/forgot-password.js";
import { createLoginUseCase } from "./application/login.js";
import { createLogoutUseCase } from "./application/logout.js";
import type { AuthDeps, Mailer } from "./application/ports.js";
import { createRefreshUseCase } from "./application/refresh.js";
import { createRegisterUseCase } from "./application/register.js";
import { createResendVerificationUseCase } from "./application/resend-verification.js";
import { createResetPasswordUseCase } from "./application/reset-password.js";
import { createResolveActorStateUseCase } from "./application/resolve-actor-state.js";
import { createVerifyEmailUseCase } from "./application/verify-email.js";
import { verifyPassword } from "./domain/password.js";
import type { SigningKey } from "./domain/jwt.js";
import { TtlCache } from "./domain/ttl-cache.js";
import { KyselyAuthTokenRepository, KyselySessionRepository } from "./infrastructure/repo.js";
import { createAdminAuthRouter } from "./interface/admin-router.js";
import {
  createActorContextMiddleware,
  createBearerAuthSecurityHandler,
} from "./interface/middleware.js";
import { createAuthRouter } from "./interface/router.js";

export type { Mailer, SentEmail } from "./application/ports.js";
export { parseSigningKeys, type SigningKey } from "./domain/jwt.js";
export { SmtpMailer } from "./infrastructure/mailer-smtp.js";
export { FakeMailer } from "./infrastructure/mailer-fake.js";
export type { AdminAccessIssuer, AdminAccessLink } from "./application/admin-recovery.js";

/** ADR-041: emissor das ligações de convite/recuperação de administrador, sem o resto do módulo (CLI `create-platform-admin`). */
export function createAdminAccess(deps: {
  users: Pick<UsersModule, "setPasswordHash">;
  mailer: Mailer;
  logger: Logger;
  clock: Clock;
  appBaseUrl: string;
}): AdminAccessIssuer<Kysely<Database>> {
  const recovery: AdminRecoveryDeps<Kysely<Database>> = {
    authTokenRepo: new KyselyAuthTokenRepository(),
    sessionRepo: new KyselySessionRepository(),
    setPasswordHash: deps.users.setPasswordHash,
    mailer: deps.mailer,
    logger: deps.logger,
    clock: deps.clock,
    appBaseUrl: deps.appBaseUrl,
  };
  return createAdminAccessIssuer(recovery);
}

/** Contadores próprios do lado de administrador (BR-ADM-18): falhar numa conta de família não o bloqueia, e vice-versa. */
function adminScoped(limiter: RateLimiter): RateLimiter {
  // Só `[A-Za-z0-9-]`: os sujeitos sem PII (ids) não aceitam outros caracteres (ADR-038).
  const scoped = (key: RateLimitKey): RateLimitKey => ({ ...key, subject: `admin-${key.subject}` });
  return {
    consume: (key, rule, options) => limiter.consume(scoped(key), rule, options),
    peek: (key, rule, options) => limiter.peek(scoped(key), rule, options),
    reset: (key) => limiter.reset(scoped(key)),
  };
}

/** Cache do estado da conta/termos por pedido (authentication.md §1/ADR-007: "cache ≤60 s"). */
const ACCOUNT_STATE_CACHE_TTL_MS = 60_000;

export interface AuthModuleDeps {
  db: Kysely<Database>;
  audit: AuditModule;
  users: UsersModule;
  /** modules.md §3.7: só para consumir o convite de conta de dependente no registo (UC-MEM-05). */
  families: FamiliesModule;
  clock: Clock;
  mailer: Mailer;
  logger: Logger;
  /** Porta assíncrona (ADR-038), namespace `auth`; injetada pela composição. */
  rateLimiter: RateLimiter;
  signingKeys: SigningKey[];
  accessTtlSeconds: number;
  refreshTtlMs: number;
  appBaseUrl: string;
  cookieDomain: string;
  /** `TERMS_VERSION` (config). */
  currentTermsVersion: string;
}

export interface AuthModule {
  router: Router;
  /** `/admin-portal/auth/*` (ADR-041). */
  adminRouter: Router;
  /** Convite e recuperação de administradores, para o módulo `admin`. */
  adminAccess: AdminAccessIssuer<Kysely<Database>>;
  /** Handlers de segurança para `createApp({ securityHandlers })` (ex.: `bearerAuth`). */
  securityHandlers: SecurityHandlers;
  /** Middleware a montar logo após `OpenApiValidator` (preenche `platform/actor`, aplica B6). */
  actorContextMiddleware: ReturnType<typeof createActorContextMiddleware>;
  /** Confirmação forte (UC-ACC-05): a palavra-passe pertence à conta indicada? */
  verifyPassword: (userId: string, password: string) => Promise<boolean>;
  /** Para `admin` (BR-ADM-01/02): repor acesso (revoga sessões + e-mail; nunca devolve o token) e estatísticas de sessões. */
  resetUserAccess: ReturnType<typeof createResetUserAccessUseCase<Kysely<Database>>>;
  getSessionStats: ReturnType<typeof createGetSessionStatsUseCase<Kysely<Database>>>;
  revokeAllSessions: ReturnType<typeof createRevokeAllSessionsUseCase<Kysely<Database>>>;
}

/** Composition root chama isto uma vez por processo (main/api.ts). */
export function createAuthModule(deps: AuthModuleDeps): AuthModule {
  const authTokenRepo = new KyselyAuthTokenRepository();
  const sessionRepo = new KyselySessionRepository();
  const accountStateCache = new TtlCache<{
    platformAdmin: boolean;
    suspended: boolean;
    termsReacceptanceRequired: boolean;
  }>(deps.clock, ACCOUNT_STATE_CACHE_TTL_MS);

  const authDeps: AuthDeps<Kysely<Database>> = {
    usersPort: {
      createAccount: deps.users.createAccount,
      byEmail: deps.users.byEmail,
      byId: deps.users.byId,
      setEmailVerified: deps.users.setEmailVerified,
      setPasswordHash: deps.users.setPasswordHash,
    },
    families: {
      resolveInvitationType: deps.families.resolveInvitationType,
      resolveDependentAccountInvitation: deps.families.resolveDependentAccountInvitation,
      finalizeDependentAccountInvitation: deps.families.finalizeDependentAccountInvitation,
      resolveMemberInvitation: deps.families.resolveMemberInvitation,
      finalizeMemberInvitation: deps.families.finalizeMemberInvitation,
    },
    authTokenRepo,
    sessionRepo,
    audit: deps.audit,
    db: deps.db,
    withTransaction: (fn) => withTransaction(deps.db, fn),
    clock: deps.clock,
    mailer: deps.mailer,
    logger: deps.logger,
    rateLimiter: deps.rateLimiter,
    signingKeys: deps.signingKeys,
    accessTtlSeconds: deps.accessTtlSeconds,
    refreshTtlMs: deps.refreshTtlMs,
    appBaseUrl: deps.appBaseUrl,
    currentTermsVersion: deps.currentTermsVersion,
  };

  const resolveActorState = createResolveActorStateUseCase(authDeps, accountStateCache);

  // ADR-041: o lado de administrador usa os mesmos casos de uso, mas só vê contas de administrador com acesso.
  const adminDeps: AuthDeps<Kysely<Database>> = {
    ...authDeps,
    usersPort: {
      ...authDeps.usersPort,
      byEmail: async (trx, email) => {
        const user = await deps.users.adminByEmail(trx, email);
        return user?.adminRole ? user : null;
      },
    },
    rateLimiter: adminScoped(deps.rateLimiter),
  };
  const adminAccess = createAdminAccess(deps);
  const adminRouter = createAdminAuthRouter(
    {
      login: createLoginUseCase(adminDeps),
      refresh: createRefreshUseCase(adminDeps, (user) => user.platformRole === "PLATFORM_ADMIN" && user.adminRole !== undefined),
      logout: createLogoutUseCase(adminDeps),
      forgotPassword: createAdminForgotPasswordUseCase(adminDeps, adminAccess),
      resetPassword: createResetPasswordUseCase(adminDeps, { activatePending: true }),
      changePassword: createChangePasswordUseCase(adminDeps),
    },
    deps.cookieDomain,
  );

  const router = createAuthRouter(
    {
      register: createRegisterUseCase(authDeps),
      verifyEmail: createVerifyEmailUseCase(authDeps),
      resendVerification: createResendVerificationUseCase(authDeps),
      login: createLoginUseCase(authDeps),
      refresh: createRefreshUseCase(authDeps, (user) => user.platformRole !== "PLATFORM_ADMIN"),
      logout: createLogoutUseCase(authDeps),
      forgotPassword: createForgotPasswordUseCase(authDeps),
      resetPassword: createResetPasswordUseCase(authDeps),
      changePassword: createChangePasswordUseCase(authDeps),
    },
    deps.cookieDomain,
  );

  return {
    router,
    adminRouter,
    adminAccess,
    resetUserAccess: createResetUserAccessUseCase(authDeps),
    getSessionStats: createGetSessionStatsUseCase(authDeps),
    revokeAllSessions: createRevokeAllSessionsUseCase(authDeps),
    verifyPassword: async (userId, password) => {
      const user = await deps.users.byId(deps.db, userId);
      return user ? verifyPassword(user.passwordHash, password) : false;
    },
    securityHandlers: {
      bearerAuth: createBearerAuthSecurityHandler({
        signingKeys: deps.signingKeys,
        clock: deps.clock,
      }),
    },
    actorContextMiddleware: createActorContextMiddleware({ resolveActorState, generalRateLimiter: deps.rateLimiter }),
  };
}
