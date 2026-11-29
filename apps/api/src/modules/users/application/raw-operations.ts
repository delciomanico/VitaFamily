// Operações cruas expostas pela raiz do módulo para o `auth` chamar (nenhuma regra de negócio
// além da normalização de entrada e do tipo de conta, ADR-041) — ver CLAUDE.md M1 §3: `createAccount`, `byEmail`, `byId`,
// `setEmailVerified`, `setPasswordHash`.
import { normalizeEmail } from "../domain/user.js";
import type { User } from "../domain/user.js";
import type { AccountListFilter, AccountPage, AdminAccessChanges, NewAdminAccount, NewUserRecord, Suspension, UsersRepository } from "./ports.js";

export function createRawOperations<Trx>(usersRepo: UsersRepository<Trx>): {
  createAccount: (trx: Trx, record: NewUserRecord) => Promise<User>;
  byEmail: (trx: Trx, email: string) => Promise<User | null>;
  byId: (trx: Trx, id: string) => Promise<User | null>;
  setEmailVerified: (trx: Trx, id: string, verifiedAt: Date) => Promise<User>;
  setPasswordHash: (trx: Trx, id: string, passwordHash: string) => Promise<void>;
  listAccounts: (trx: Trx, filter: AccountListFilter) => Promise<AccountPage>;
  setSuspension: (trx: Trx, id: string, suspension: Suspension | null) => Promise<User>;
  adminByEmail: (trx: Trx, email: string) => Promise<User | null>;
  createAdminAccount: (trx: Trx, account: NewAdminAccount) => Promise<User>;
  setAdminAccess: (trx: Trx, id: string, changes: AdminAccessChanges) => Promise<User>;
  lockAdmins: (trx: Trx) => Promise<User[]>;
  listActiveNonAdminIds: (trx: Trx, onlyIds?: string[]) => Promise<string[]>;
  findBriefs: (trx: Trx, ids: string[]) => Promise<{ id: string; email: string; name: string }[]>;
  deleteAccount: (trx: Trx, id: string) => Promise<void>;
} {
  return {
    createAccount: (trx, record) =>
      usersRepo.insert(trx, { ...record, email: normalizeEmail(record.email) }),
    // ADR-041: `byEmail` é sempre a conta de família; a de administrador pede-se explicitamente.
    byEmail: (trx, email) => usersRepo.findByEmail(trx, normalizeEmail(email), "NONE"),
    adminByEmail: (trx, email) => usersRepo.findByEmail(trx, normalizeEmail(email), "PLATFORM_ADMIN"),
    createAdminAccount: (trx, account) =>
      usersRepo.insert(trx, {
        id: account.id,
        email: normalizeEmail(account.email),
        name: account.name,
        passwordHash: account.passwordHash,
        // Sem significado numa conta de administrador (schema.md §17): a coluna é obrigatória.
        birthDate: "1900-01-01",
        timezone: "Africa/Luanda",
        termsAcceptedVersion: account.termsVersion,
        termsAcceptedAt: account.createdAt,
        createdAt: account.createdAt,
        platformRole: "PLATFORM_ADMIN",
        adminRole: account.adminRole,
      }),
    byId: (trx, id) => usersRepo.findById(trx, id),
    setEmailVerified: (trx, id, verifiedAt) => usersRepo.updateEmailVerified(trx, id, verifiedAt),
    setPasswordHash: (trx, id, passwordHash) => usersRepo.updatePasswordHash(trx, id, passwordHash),
    listAccounts: (trx, filter) => usersRepo.listAll(trx, filter),
    setSuspension: (trx, id, suspension) => usersRepo.setSuspension(trx, id, suspension),
    setAdminAccess: (trx, id, changes) => usersRepo.updateAdminAccess(trx, id, changes),
    lockAdmins: (trx) => usersRepo.lockAdmins(trx),
    listActiveNonAdminIds: (trx, onlyIds) => usersRepo.listActiveNonAdminIds(trx, onlyIds),
    findBriefs: (trx, ids) => usersRepo.findBriefs(trx, ids),
    deleteAccount: (trx, id) => usersRepo.deleteById(trx, id),
  };
}
