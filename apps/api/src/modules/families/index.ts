// Raiz do módulo `families` (ADR-015/conventions.md §1): única API pública importável por outros
// módulos e pelo composition root (`main/api.ts`). M2 (plan.md): família, membros, dependentes,
// tutela, convites, limites, papéis — exceto fluxos de ciclo de vida (M9) e autorização por
// categoria de dados de saúde (`AccessPolicy`, M3). As verificações em `application/membership.ts`
// (`requireAdmin`, `assertCanActOnMember`, `assertCanManageGuardians`) são invariantes estruturais
// da própria entidade `FamilyMember`/`Guardianship` (authorization.md §4: ações estruturais —
// convites, papéis, tutela) e ficam aqui, não em `access`: `access` depende de `families`
// (modules.md §2) e nunca o inverso, pelo que não poderia substituir chamadas feitas por este
// módulo sem um ciclo. `AccessPolicy.can()` (M3) decide a matriz de categorias de dados de saúde
// (authorization.md §3) e a gestão de `SharingGrant` para os módulos de saúde (M4+), consultando
// as operações cruas abaixo (mesmo critério de `UsersModule.byId`/`byEmail`).
import type { Router } from "express";
import type { Kysely } from "kysely";
import type { Clock } from "../../platform/clock/index.js";
import type { Database } from "../../platform/db/index.js";
import { withTransaction } from "../../platform/db/index.js";
import type { AuditModule } from "../audit/index.js";
import type { UsersModule } from "../users/index.js";
import type { BloodType, FamilyMember } from "./domain/member.js";
import { createAcceptInvitationUseCase } from "./application/accept-invitation.js";
import { createAddGuardianUseCase } from "./application/add-guardian.js";
import { createCreateDependentAccountInvitationUseCase } from "./application/create-dependent-account-invitation.js";
import { createCreateFamilyUseCase } from "./application/create-family.js";
import { createCreateInvitationUseCase } from "./application/create-invitation.js";
import { createCreateMemberUseCase } from "./application/create-member.js";
import { createDeleteFamilyUseCase } from "./application/delete-family.js";
import {
  createFinalizeDependentAccountInvitationUseCase,
  type FinalizeDependentAccountInvitationInput,
} from "./application/finalize-dependent-account-invitation.js";
import {
  createFinalizeMemberInvitationUseCase,
  type FinalizeMemberInvitationInput,
} from "./application/finalize-member-invitation.js";
import { createGetEffectiveTimezoneUseCase } from "./application/get-effective-timezone.js";
import { createGetFamilyUseCase } from "./application/get-family.js";
import { createGetMemberUseCase } from "./application/get-member.js";
import { createLeaveFamilyUseCase } from "./application/leave-family.js";
import { createListFamiliesUseCase } from "./application/list-families.js";
import { createListGuardiansUseCase } from "./application/list-guardians.js";
import { createListInvitationsUseCase } from "./application/list-invitations.js";
import { createListMembersUseCase } from "./application/list-members.js";
import { createLookupInvitationUseCase } from "./application/lookup-invitation.js";
import {
  createResolveDependentAccountInvitationUseCase,
  type ResolvedDependentAccountInvitation,
} from "./application/resolve-dependent-account-invitation.js";
import {
  createResolveMemberInvitationUseCase,
  type ResolvedMemberInvitation,
} from "./application/resolve-member-invitation.js";
import { hashOpaqueToken } from "./domain/token.js";
import { ClosedRateLimiter, type RateLimiter } from "../../platform/rate-limit/async.js";
import type { FamiliesDeps, Mailer, MemberDataPort, RequestContext } from "./application/ports.js";
import { createRemoveGuardianUseCase } from "./application/remove-guardian.js";
import { createRemoveMemberUseCase } from "./application/remove-member.js";
import { createRevokeInvitationUseCase } from "./application/revoke-invitation.js";
import { createSetDependentUseCase } from "./application/set-dependent.js";
import { createSetMemberRoleUseCase } from "./application/set-member-role.js";
import { createSetPrimaryGuardianUseCase } from "./application/set-primary-guardian.js";
import { createUpdateFamilyUseCase } from "./application/update-family.js";
import { createUpdateMemberUseCase } from "./application/update-member.js";
import {
  KyselyFamiliesRepository,
  KyselyGuardianshipsRepository,
  KyselyInvitationsRepository,
  KyselyMembersRepository,
} from "./infrastructure/repo.js";
import type { LifecycleRepository } from "./application/lifecycle-ops.js";
import { KyselyLifecycleRepository } from "./infrastructure/lifecycle-repo.js";
import { toFamilyResponse, toMemberResponse } from "./interface/dto.js";
import { createFamiliesRouter, type FamiliesController } from "./interface/router.js";

export type { Family } from "./domain/family.js";
export type { Guardianship } from "./domain/guardianship.js";
export type { Invitation, InvitationStatus, InvitationType } from "./domain/invitation.js";
export type { BloodType, FamilyMember, FamilyRole, MemberStatus } from "./domain/member.js";
export type { LifecycleRepository, LifecycleTarget } from "./application/lifecycle-ops.js";
export type { Mailer, MemberDataPort, SentEmail } from "./application/ports.js";
export type { ResolvedDependentAccountInvitation } from "./application/resolve-dependent-account-invitation.js";
export type { FinalizeDependentAccountInvitationInput } from "./application/finalize-dependent-account-invitation.js";
export type { ResolvedMemberInvitation } from "./application/resolve-member-invitation.js";
export type { FinalizeMemberInvitationInput } from "./application/finalize-member-invitation.js";
export { SmtpMailer } from "./infrastructure/mailer-smtp.js";

export interface FamiliesModuleDeps {
  db: Kysely<Database>;
  audit: AuditModule;
  users: UsersModule;
  clock: Clock;
  /** Porta assíncrona (ADR-038), namespace `families`. Ausente (worker, scripts) => falha fechada. */
  rateLimiter?: RateLimiter;
  mailer: Mailer;
  /** `APP_BASE_URL` (config) — link no e-mail de convite. */
  appBaseUrl: string;
  /** Eliminação de ficheiros e pacote de dados ao sair/remover (ligado pela raiz a `documents`/`lifecycle`). */
  memberData: MemberDataPort<Kysely<Database>>;
}

export interface FamiliesModule {
  router: Router;
  /** Leitura para `reports` (mesma autorização do `GET /families/{id}/members`). */
  /** Para os jobs de `lifecycle` (maioridade, bloqueio e apagamento a 90 dias — UC-MEM-10, BR-MEM-10/11). */
  lifecycleOps: LifecycleRepository<Kysely<Database>>;
  /** Para `lifecycle` (UC-ACC-05): sair/eliminar famílias em nome do utilizador, com as mesmas regras e auditoria. */
  actions: {
    leaveFamily: (userId: string, familyId: string, context: RequestContext) => Promise<void>;
    deleteFamily: (userId: string, familyId: string, context: RequestContext) => Promise<void>;
  };
  reads: {
    listFamilies: (userId: string) => Promise<Record<string, unknown>[]>;
    listMembers: (userId: string, familyId: string) => Promise<Record<string, unknown>[]>;
  };
  // Operações cruas para o módulo `auth` chamar dentro da MESMA transação de `POST /auth/register`
  // (modules.md §3.7, UC-MEM-05/BR-MEM-12/13/17) — mesmo critério de `UsersModule.createAccount`.
  resolveDependentAccountInvitation: (
    trx: Kysely<Database>,
    token: string,
    email: string,
  ) => Promise<ResolvedDependentAccountInvitation>;
  finalizeDependentAccountInvitation: (
    trx: Kysely<Database>,
    input: FinalizeDependentAccountInvitationInput,
    context: RequestContext,
  ) => Promise<void>;
  // UC-MEM-03 (change control): par resolve/finalize análogo ao de cima, mas para convites tipo
  // `MEMBER` — permite a `auth/register.ts` criar a conta E aceitar o convite no mesmo pedido
  // (ver resolve-member-invitation.ts).
  resolveMemberInvitation: (trx: Kysely<Database>, token: string, email: string) => Promise<ResolvedMemberInvitation>;
  finalizeMemberInvitation: (
    trx: Kysely<Database>,
    input: FinalizeMemberInvitationInput,
    context: RequestContext,
  ) => Promise<void>;
  /** Leitura crua, sem validar estado — só para `auth/register.ts` decidir qual par resolve/
   * finalize chamar antes de abrir a transação de registo (token desconhecido ⇒ `null`, delegado
   * ao par `DEPENDENT_ACCOUNT` para manter `INVITATION_INVALID`). */
  resolveInvitationType: (trx: Kysely<Database>, token: string) => Promise<"MEMBER" | "DEPENDENT_ACCOUNT" | null>;
  // Operações cruas para o módulo `access` consumir pela raiz (modules.md §2: `access` depende de
  // `families`) — mesmo critério de `UsersModule.byId`/`byEmail`. `AccessPolicy.can()` (M3)
  // resolve pertença (authorization.md §2 passo 3) e a relação `TUTOR_OF` (passo 5) só por aqui;
  // nunca acede às tabelas `family_members`/`guardianships` diretamente (conventions.md §3.5).
  findMemberByUserId: (trx: Kysely<Database>, familyId: string, userId: string) => Promise<FamilyMember | null>;
  findMemberById: (trx: Kysely<Database>, familyId: string, memberId: string) => Promise<FamilyMember | null>;
  /** D20 (ADR-024): membro `SELF` ativo de um utilizador, sem conhecer a família — ligado a `appointments` pela raiz (walk-in). */
  findActiveSelfMemberOfUser: (trx: Kysely<Database>, userId: string) => Promise<FamilyMember | null>;
  isGuardianOf: (trx: Kysely<Database>, familyId: string, dependentId: string, guardianId: string) => Promise<boolean>;
  // Operações cruas para o módulo `health-records` consumir pela raiz (modules.md §3 nota 9,
  // M4): `blood_type` vive em `family_members`, mas a decisão de autorização (categoria
  // ALLERGIES) é de `access.policy.can()`, não desta função — aqui só se lê/escreve a coluna.
  getBloodType: (trx: Kysely<Database>, familyId: string, memberId: string) => Promise<BloodType | null>;
  setBloodType: (trx: Kysely<Database>, familyId: string, memberId: string, bloodType: BloodType) => Promise<BloodType>;
  // Operação crua para `access` consumir pela raiz (modules.md §2: `access` depende de `families`),
  // que por sua vez a expõe a `medications` (M6, nota 10 — ver `modules.md`): fuso efetivo do
  // sujeito (Q8/DM6/BR-MED-08) para gerar/recalcular ocorrências de toma sem `medications` precisar
  // de depender diretamente de `families`.
  getEffectiveTimezone: (trx: Kysely<Database>, familyId: string, memberId: string) => Promise<string>;
  // Operação crua para `alerts` consumir pela raiz (modules.md §2, M8): destinatários de um
  // dependente (FR-ALR-08/BR-PRV-06) são os tutores com conta — `alerts` nunca acede a
  // `guardianships`/`family_members` diretamente (conventions.md §3.5). Só devolve tutores com
  // `userId` (todos, por `isEligibleGuardian`, mas a verificação fica aqui, não em `alerts`).
  listGuardianUserIds: (trx: Kysely<Database>, familyId: string, dependentId: string) => Promise<string[]>;
  // Contagem (sem nomes nem ids) para o detalhe operacional do Platform Admin (BR-ADM-01, D4/R10);
  // ligada a `admin` por porta no composition root.
  countFamiliesOfUser: (trx: Kysely<Database>, userId: string) => Promise<number>;
  /** ADR-040: destinatários de avisos por grupo (ligada a `support` por porta). */
  listUserIdsByMembership: (trx: Kysely<Database>, role?: "FAMILY_ADMIN" | "FAMILY_MEMBER") => Promise<string[]>;
}

/** Composition root chama isto uma vez por processo (main/api.ts). */
export function createFamiliesModule(deps: FamiliesModuleDeps): FamiliesModule {
  const familiesRepo = new KyselyFamiliesRepository();
  const membersRepo = new KyselyMembersRepository();
  const guardianshipsRepo = new KyselyGuardianshipsRepository();
  const invitationsRepo = new KyselyInvitationsRepository();

  const familiesDeps: FamiliesDeps<Kysely<Database>> = {
    familiesRepo,
    membersRepo,
    guardianshipsRepo,
    invitationsRepo,
    usersPort: {
      byId: deps.users.byId,
      byEmail: deps.users.byEmail,
    },
    memberData: deps.memberData,
    audit: deps.audit,
    db: deps.db,
    withTransaction: (fn) => withTransaction(deps.db, fn),
    clock: deps.clock,
    mailer: deps.mailer,
    appBaseUrl: deps.appBaseUrl,
    invitationRateLimiter: deps.rateLimiter ?? new ClosedRateLimiter(),
  };

  const controller: FamiliesController = {
    createFamily: createCreateFamilyUseCase(familiesDeps),
    listFamilies: createListFamiliesUseCase(familiesDeps),
    getFamily: createGetFamilyUseCase(familiesDeps),
    updateFamily: createUpdateFamilyUseCase(familiesDeps),
    deleteFamily: createDeleteFamilyUseCase(familiesDeps),
    leaveFamily: createLeaveFamilyUseCase(familiesDeps),

    listMembers: createListMembersUseCase(familiesDeps),
    createMember: createCreateMemberUseCase(familiesDeps),
    getMember: createGetMemberUseCase(familiesDeps),
    updateMember: createUpdateMemberUseCase(familiesDeps),
    removeMember: createRemoveMemberUseCase(familiesDeps),
    setMemberRole: createSetMemberRoleUseCase(familiesDeps),
    setDependent: createSetDependentUseCase(familiesDeps),

    listGuardians: createListGuardiansUseCase(familiesDeps),
    addGuardian: createAddGuardianUseCase(familiesDeps),
    removeGuardian: createRemoveGuardianUseCase(familiesDeps),
    setPrimaryGuardian: createSetPrimaryGuardianUseCase(familiesDeps),

    listInvitations: createListInvitationsUseCase(familiesDeps),
    createInvitation: createCreateInvitationUseCase(familiesDeps),
    revokeInvitation: createRevokeInvitationUseCase(familiesDeps),
    createDependentAccountInvitation: createCreateDependentAccountInvitationUseCase(familiesDeps),
    lookupInvitation: createLookupInvitationUseCase(familiesDeps),
    acceptInvitation: createAcceptInvitationUseCase(familiesDeps),
  };

  return {
    router: createFamiliesRouter(controller),
    lifecycleOps: new KyselyLifecycleRepository(),
    actions: {
      leaveFamily: async (userId, familyId, context) => {
        await controller.leaveFamily(userId, familyId, { dataChoice: "DELETE" }, context);
      },
      deleteFamily: (userId, familyId, context) => controller.deleteFamily(userId, familyId, context),
    },
    reads: {
      listFamilies: async (userId) => (await controller.listFamilies(userId)).map(toFamilyResponse),
      listMembers: async (userId, familyId) => (await controller.listMembers(userId, familyId)).map(toMemberResponse),
    },
    resolveDependentAccountInvitation: createResolveDependentAccountInvitationUseCase(familiesDeps),
    finalizeDependentAccountInvitation: createFinalizeDependentAccountInvitationUseCase(familiesDeps),
    resolveMemberInvitation: createResolveMemberInvitationUseCase(familiesDeps),
    finalizeMemberInvitation: createFinalizeMemberInvitationUseCase(familiesDeps),
    resolveInvitationType: async (trx, token) => {
      const invitation = await invitationsRepo.findByTokenHash(trx, hashOpaqueToken(token));
      return invitation?.type ?? null;
    },
    countFamiliesOfUser: async (trx, userId) => (await membersRepo.listFamilyIdsForUser(trx, userId)).length,
    listUserIdsByMembership: (trx, role) => membersRepo.listUserIdsByMembership(trx, role),
    findMemberByUserId: (trx, familyId, userId) => membersRepo.findByUserId(trx, familyId, userId),
    findMemberById: (trx, familyId, memberId) => membersRepo.findById(trx, familyId, memberId),
    findActiveSelfMemberOfUser: (trx, userId) => membersRepo.findActiveSelfOfUser(trx, userId),
    isGuardianOf: async (trx, familyId, dependentId, guardianId) =>
      (await guardianshipsRepo.find(trx, familyId, dependentId, guardianId)) !== null,
    getBloodType: (trx, familyId, memberId) => membersRepo.getBloodType(trx, familyId, memberId),
    setBloodType: (trx, familyId, memberId, bloodType) => membersRepo.setBloodType(trx, familyId, memberId, bloodType),
    getEffectiveTimezone: createGetEffectiveTimezoneUseCase(familiesDeps),
    listGuardianUserIds: async (trx, familyId, dependentId) => {
      const guardianships = await guardianshipsRepo.listByDependent(trx, familyId, dependentId);
      const userIds: string[] = [];
      for (const guardianship of guardianships) {
        const guardian = await membersRepo.findById(trx, familyId, guardianship.guardianId);
        if (guardian?.userId) {
          userIds.push(guardian.userId);
        }
      }
      return userIds;
    },
  };
}
