// CLI "create-platform-admin <email> [nome]" (environment.md §4, ADR-041): cria ou recupera o Super admin e escreve no terminal a
// ligação para definir a palavra-passe. Comando explícito e auditado (ação SYSTEM).
// Uso (produção): docker exec api node apps/api/dist/src/main/create-platform-admin.js <email> "<nome>"
import { loadConfig } from "../platform/config/index.js";
import { SystemClock } from "../platform/clock/index.js";
import { createDb, createPool, withTransaction } from "../platform/db/index.js";
import { createLogger } from "../platform/logger/index.js";
import { createCreatePlatformAdminUseCase } from "../modules/admin/index.js";
import { createAuditModule } from "../modules/audit/index.js";
import { createAdminAccess, SmtpMailer } from "../modules/auth/index.js";
import { createUsersModule } from "../modules/users/index.js";

export async function main(argv: string[]): Promise<number> {
  const email = argv[2]?.trim().toLowerCase();
  const name = argv.slice(3).join(" ").trim();
  if (!email?.includes("@")) {
    console.error('Uso: create-platform-admin <email> ["Nome da pessoa"]');
    return 1;
  }

  const config = loadConfig();
  const pool = createPool(config.DATABASE_URL);
  const db = createDb(pool);
  const clock = new SystemClock();
  try {
    const audit = createAuditModule({ db });
    const users = createUsersModule({ db, audit, clock, currentTermsVersion: config.TERMS_VERSION });
    const access = createAdminAccess({
      users,
      mailer: new SmtpMailer(config.SMTP_URL, config.MAIL_FROM),
      logger: createLogger({ level: config.LOG_LEVEL }),
      clock,
      appBaseUrl: config.APP_BASE_URL,
    });
    const run = createCreatePlatformAdminUseCase({
      users,
      access,
      currentTermsVersion: config.TERMS_VERSION,
      audit,
      clock,
      withTransaction: (fn) => withTransaction(db, fn),
    });
    const result = await run(email, name || undefined);
    console.log(
      result.status === "INVITED"
        ? `Super admin "${email}". Defina a palavra-passe nesta ligação (48 horas, uma só vez):`
        : `"${email}" já é Super admin; a palavra-passe atual continua válida. Para definir uma nova (1 hora, uma só vez):`,
    );
    console.log(result.link);
    return 0;
  } finally {
    await pool.end();
  }
}

main(process.argv).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);
