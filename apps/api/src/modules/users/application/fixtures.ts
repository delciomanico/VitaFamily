// Fakes em memória das portas de `users` para testes de casos de uso. Não é ficheiro de teste.
import type { Clock } from "../../../platform/clock/index.js";
import type { AuditEvent } from "../../audit/index.js";
import type { User } from "../domain/user.js";
import type { AccountListFilter, AdminAccessChanges, AccountPage, AuditPort, NewUserRecord, ProfileChanges, Suspension, UsersDeps, UsersRepository } from "./ports.js";

export type FakeTrx = Record<string, never>;
const FAKE_TRX: FakeTrx = {};

export class FakeUsersRepository implements UsersRepository<FakeTrx> {
  readonly byId = new Map<string, User>();

  async insert(_trx: FakeTrx, record: NewUserRecord): Promise<User> {
    const user: User = {
      id: record.id,
      email: record.email,
      passwordHash: record.passwordHash,
      name: record.name,
      birthDate: record.birthDate,
      ...(record.adminRole ? { adminRole: record.adminRole } : {}),
      timezone: record.timezone,
      status: "PENDING_VERIFICATION",
      platformRole: record.platformRole ?? "NONE",
      termsAcceptedVersion: record.termsAcceptedVersion,
      termsAcceptedAt: record.termsAcceptedAt,
      createdAt: record.createdAt,
    };
    this.byId.set(user.id, user);
    return Promise.resolve(user);
  }

  listAll(_trx: FakeTrx, filter: AccountListFilter): Promise<AccountPage> {
    const all = [...this.byId.values()].filter((u) => !filter.status || u.status === filter.status);
    return Promise.resolve({ items: all.slice(0, filter.limit), nextCursor: null });
  }

  setSuspension(_trx: FakeTrx, id: string, suspension: Suspension | null): Promise<User> {
    const user = this.byId.get(id);
    if (!user) throw new Error("utilizador inexistente no fake");
    const updated: User = { ...user, status: suspension ? "SUSPENDED" : user.emailVerifiedAt ? "ACTIVE" : "PENDING_VERIFICATION" };
    delete updated.suspendedAt;
    delete updated.suspensionReason;
    if (suspension) {
      updated.suspendedAt = suspension.at;
      updated.suspensionReason = suspension.reason;
    }
    this.byId.set(id, updated);
    return Promise.resolve(updated);
  }

  deleteById(_trx: FakeTrx, id: string): Promise<void> {
    this.byId.delete(id);
    return Promise.resolve();
  }

  lockAdmins(_trx: FakeTrx): Promise<User[]> {
    return Promise.reject(new Error("não usado nestes testes"));
  }

  listActiveNonAdminIds(_trx: FakeTrx): Promise<string[]> {
    return Promise.reject(new Error("não usado nestes testes"));
  }

  findBriefs(_trx: FakeTrx): Promise<{ id: string; email: string; name: string }[]> {
    return Promise.reject(new Error("não usado nestes testes"));
  }

  updateAdminAccess(_trx: FakeTrx, id: string, changes: AdminAccessChanges): Promise<User> {
    const user = this.byId.get(id);
    if (!user) throw new Error("utilizador inexistente no fake");
    const updated: User = {
      ...user,
      ...(changes.name !== undefined ? { name: changes.name } : {}),
      ...(changes.pending ? { status: "PENDING_VERIFICATION" as const } : {}),
    };
    if (changes.role) updated.adminRole = changes.role;
    else delete updated.adminRole;
    this.byId.set(id, updated);
    return Promise.resolve(updated);
  }

  async findByEmail(_trx: FakeTrx, email: string, platformRole: User["platformRole"]): Promise<User | null> {
    for (const user of this.byId.values()) {
      if (user.email === email && user.platformRole === platformRole) {
        return Promise.resolve(user);
      }
    }
    return Promise.resolve(null);
  }

  async findById(_trx: FakeTrx, id: string): Promise<User | null> {
    return Promise.resolve(this.byId.get(id) ?? null);
  }

  async updateProfile(_trx: FakeTrx, id: string, changes: ProfileChanges): Promise<User> {
    const user = this.byId.get(id);
    if (!user) {
      throw new Error("utilizador inexistente no fake");
    }
    const updated: User = { ...user, ...changes };
    this.byId.set(id, updated);
    return Promise.resolve(updated);
  }

  async updateTermsAcceptance(_trx: FakeTrx, id: string, version: string, acceptedAt: Date): Promise<User> {
    const user = this.byId.get(id);
    if (!user) {
      throw new Error("utilizador inexistente no fake");
    }
    const updated: User = { ...user, termsAcceptedVersion: version, termsAcceptedAt: acceptedAt };
    this.byId.set(id, updated);
    return Promise.resolve(updated);
  }

  async updateEmailVerified(_trx: FakeTrx, id: string, verifiedAt: Date): Promise<User> {
    const user = this.byId.get(id);
    if (!user) {
      throw new Error("utilizador inexistente no fake");
    }
    const updated: User = { ...user, status: "ACTIVE", emailVerifiedAt: verifiedAt };
    this.byId.set(id, updated);
    return Promise.resolve(updated);
  }

  async updatePasswordHash(_trx: FakeTrx, id: string, passwordHash: string): Promise<void> {
    const user = this.byId.get(id);
    if (user) {
      this.byId.set(id, { ...user, passwordHash });
    }
    return Promise.resolve();
  }

  seed(user: User): void {
    this.byId.set(user.id, user);
  }
}

export class FakeAuditPort implements AuditPort<FakeTrx> {
  readonly events: AuditEvent[] = [];

  async record(_trx: FakeTrx, event: AuditEvent): Promise<void> {
    this.events.push(event);
    return Promise.resolve();
  }
}

export interface UsersFixtures {
  deps: UsersDeps<FakeTrx>;
  usersRepo: FakeUsersRepository;
  audit: FakeAuditPort;
}

export function createUsersFixtures(clock: Clock, currentTermsVersion = "1.0.0"): UsersFixtures {
  const usersRepo = new FakeUsersRepository();
  const audit = new FakeAuditPort();
  const deps: UsersDeps<FakeTrx> = {
    usersRepo,
    audit,
    db: FAKE_TRX,
    withTransaction: (fn) => fn(FAKE_TRX),
    clock,
    currentTermsVersion,
  };
  return { deps, usersRepo, audit };
}
