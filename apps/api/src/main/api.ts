// Composition root do processo "api": monta o Express app (platform/http), liga as rotas de
// operações (/health, /health/ready) e arranca o servidor HTTP. Ligar um módulo novo = 1 import
// aqui + 1 registo de rotas em `registerRoutes` (ainda nenhum em M0).
import { dirname, join } from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import type { NextFunction, Request, RequestHandler, Response, Router } from "express";
import type { Kysely } from "kysely";
import PgBoss from "pg-boss";
import { loadConfig } from "../platform/config/index.js";
import { createLogger } from "../platform/logger/index.js";
import { createDb, createPool, checkConnection, withTransaction, type Database } from "../platform/db/index.js";
import { SystemClock } from "../platform/clock/index.js";
import { MinioStorage } from "../platform/storage/index.js";
import { createRateLimiting } from "../platform/rate-limit/async.js";
import { createApp } from "../platform/http/index.js";
import { createMetrics } from "../platform/metrics/index.js";
import { asyncHandler } from "../platform/http/async-handler.js";
import { ServiceUnavailableError } from "../platform/errors/index.js";
import { createAuditModule } from "../modules/audit/index.js";
import { createClinicReceiptsModule, type ClinicReceiptsModule } from "../modules/clinic-receipts/index.js";
import { createClinicReportsModule, type ClinicReportsModule } from "../modules/clinic-reports/index.js";
import { createUsersModule } from "../modules/users/index.js";
import { createAuthModule, parseSigningKeys, SmtpMailer } from "../modules/auth/index.js";
import { createFamiliesModule, SmtpMailer as FamiliesSmtpMailer } from "../modules/families/index.js";
import { createAccessModule } from "../modules/access/index.js";
import { createHealthRecordsModule } from "../modules/health-records/index.js";
import { ClamAvScanner, createDocumentsModule, type DocumentsModule } from "../modules/documents/index.js";
import { createMedicationsModule } from "../modules/medications/index.js";
import { createPrescriptionsModule, type PrescriptionsModule } from "../modules/prescriptions/index.js";
import { ClinicSmtpMailer, createClinicsModule, parseClinicSigningKeys } from "../modules/clinics/index.js";
import { createAppointmentsModule, type AppointmentsModule } from "../modules/appointments/index.js";
import { createExaminationsModule, type ExaminationsModule } from "../modules/examinations/index.js";
import { createLifecycleModule, type LifecycleModule } from "../modules/lifecycle/index.js";
import { createAdminModule } from "../modules/admin/index.js";
import { createBackupsModule } from "../modules/backups/index.js";
import { createPlatformSettingsModule } from "../modules/platform-settings/index.js";
import { createSupportModule } from "../modules/support/index.js";
import { createReportsModule } from "../modules/reports/index.js";
import { createAiAssistantModule, type SummaryFacts } from "../modules/ai-assistant/index.js";
import { createNotificationsModule, SmtpMailer as NotificationsSmtpMailer, WebPushSender } from "../modules/notifications/index.js";
import { createAlertsModule, type AlertsModule } from "../modules/alerts/index.js";
import { createRecommendationsModule } from "../modules/recommendations/index.js";
import { createProcessesModule, type ProcessesModule } from "../modules/processes/index.js";
import { createDiscoveryModule } from "../modules/discovery/index.js";
import { PgBossProfessionalNoticeQueue, createMessagingModule } from "../modules/messaging/index.js";
import { PgBossShareNotices, createRecordSharingModule, createSharedRecordsReader } from "../modules/record-sharing/index.js";
import { PgBossProfessionalNotices, PgBossProofScanQueue, createConsultationsModule, createProofUploadGuard, createSelfDealingGuard, type ConsultationsModule } from "../modules/consultations/index.js";
import { OrmedOrderRegistry, PgBossCredentialScanQueue, ProfessionalSmtpMailer, createProfessionalsModule, parseProfessionalSigningKeys } from "../modules/professionals/index.js";
import { createClinicPatientsModule, type ClinicPatientsModule } from "../modules/clinic-patients/index.js";

/**
 * Sobe a partir deste ficheiro até encontrar `relativePath`. Não usa um número fixo de "..": em
 * dev corre via `tsx` a partir de `src/main`, em produção a partir de `dist/src/main` (uma pasta
 * mais profunda) — um número fixo acerta só num dos dois. A imagem de produção (apps/api/Dockerfile)
 * não leva o monorepo completo, só `docs/05-api/openapi.yaml`; por isso procura-se este ficheiro
 * em concreto, não um marcador separado da raiz do workspace.
 */
function findUpwards(startDir: string, relativePath: string): string {
  let dir = startDir;
  for (;;) {
    const candidate = join(dir, relativePath);
    if (existsSync(candidate)) {
      return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(`Não encontrei "${relativePath}" a partir de "${startDir}".`);
    }
    dir = parent;
  }
}

const OPENAPI_SPEC_PATH = findUpwards(dirname(fileURLToPath(import.meta.url)), "docs/05-api/openapi.yaml");

/** `JWT_ACCESS_TTL`/`REFRESH_TTL` (environment.md §2) — só se suportam sufixos `s`/`m`/`h`/`d`. */
function parseDurationMs(value: string): number {
  const match = /^(\d+)(s|m|h|d)$/.exec(value);
  if (!match) {
    throw new Error(`Duração inválida: "${value}" (esperado ex.: "15m", "30d").`);
  }
  const amount = Number(match[1]);
  const unitMs = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2] as "s" | "m" | "h" | "d"];
  return amount * unitMs;
}

/** Factos neutros do Resumo de saúde para o assistente (M18): números e contagens; o assistente descarta nomes e datas absolutas (BR-AI-10). */
function summaryFacts(summary: Record<string, unknown>): SummaryFacts {
  const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  const text = (value: unknown): string => (typeof value === "string" ? value : "");
  const obj = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});
  const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map(obj) : []);
  const medication = obj(summary.medication);
  const exams = obj(summary.exams);
  const counts: Record<string, number> = {};
  for (const [section, source] of [["exams", obj(exams.byStatus)], ["appointments", obj(obj(summary.appointments).byStatus)]] as const) {
    for (const [status, value] of Object.entries(source)) counts[`${section}.${status}`] = num(value);
  }
  const prescriptions = obj(summary.prescriptions);
  if (summary.prescriptions !== undefined) counts["prescriptions.active"] = num(prescriptions.active);
  return {
    medications: list(medication.byMedication).map((m) => ({ taken: num(m.taken), notTaken: num(m.notTaken), unconfirmed: num(m.unconfirmed), adherencePct: typeof m.adherencePct === "number" ? m.adherencePct : null })),
    series: list(exams.series).map((s) => ({
      parameter: text(s.parameter),
      unit: text(s.unit),
      referenceMin: typeof s.referenceMin === "number" ? s.referenceMin : null,
      referenceMax: typeof s.referenceMax === "number" ? s.referenceMax : null,
      points: list(s.points).map((p) => ({ date: text(p.date), value: num(p.value) })).filter((p) => p.date !== ""),
    })),
    counts,
  };
}

export function main(): void {
  const config = loadConfig();
  const logger = createLogger({ level: config.LOG_LEVEL });
  const pool = createPool(config.DATABASE_URL);
  const db = createDb(pool);
  const clock = new SystemClock();
  // ADR-038: porta assíncrona `RateLimiter` (Redis); cada módulo recebe `createRateLimiter(<namespace>)`.
  // O limitador síncrono histórico de `platform/rate-limit/index.ts` só sai em RL8.
  const rateLimiting = createRateLimiting(config, { clock, logger });

  // O MinIO pode ainda estar a arrancar quando a API sobe (mesmo compose): sem repetir, o bucket
  // ficava por criar até ao próximo reinício e todos os uploads davam 500.
  async function ensureBucketWithRetry(target: { ensureBucket: () => Promise<void> }, message: string): Promise<void> {
    for (let attempt = 1; attempt <= 30; attempt++) {
      try {
        await target.ensureBucket();
        return;
      } catch (err) {
        logger.error({ err, attempt }, message);
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
    }
  }

  const audit = createAuditModule({ db, clock, rateLimiter: rateLimiting.createRateLimiter("audit") });
  const users = createUsersModule({
    db,
    audit,
    clock,
    currentTermsVersion: config.TERMS_VERSION,
  });
  // `families` antes de `auth`: auth -> families é intencional e unidirecional (modules.md §3.7,
  // UC-MEM-05/BR-MEM-12/13/17) — auth consome o convite de conta de dependente na mesma transação
  // da criação do User.
  // `families` precisa de `documents` (ficheiros) e `lifecycle` (pacote de dados), que dependem dele:
  // a porta `memberData` resolve-os tardiamente (atribuídos mais abaixo, antes de o servidor ouvir).
  const late: { prescriptions?: PrescriptionsModule; documents?: DocumentsModule; lifecycle?: LifecycleModule; examinations?: ExaminationsModule; appointments?: AppointmentsModule; clinicPatients?: ClinicPatientsModule; clinicReceipts?: ClinicReceiptsModule; clinicReports?: ClinicReportsModule; processes?: ProcessesModule; alerts?: AlertsModule; consultations?: ConsultationsModule } = {};
  const required = <T>(module: T | undefined, name: string): T => {
    if (!module) throw new Error(`${name} ainda não inicializado`);
    return module;
  };
  const families = createFamiliesModule({
    db,
    audit,
    rateLimiter: rateLimiting.createRateLimiter("families"),
    users,
    clock,
    mailer: new FamiliesSmtpMailer(config.SMTP_URL, config.MAIL_FROM),
    appBaseUrl: config.APP_BASE_URL,
    memberData: {
      purgeMemberFiles: (trx, familyId, memberId) => required(late.documents, "documents").purgeMemberFiles(trx, familyId, memberId),
      purgeFamilyFiles: (trx, familyId) => required(late.documents, "documents").purgeFamilyFiles(trx, familyId),
      exportBeforeRemoval: (input) => required(late.lifecycle, "lifecycle").exportBeforeRemoval(input),
    },
  });
  const auth = createAuthModule({
    db,
    audit,
    users,
    families,
    clock,
    mailer: new SmtpMailer(config.SMTP_URL, config.MAIL_FROM),
    logger,
    rateLimiter: rateLimiting.createRateLimiter("auth"),
    signingKeys: parseSigningKeys(config.JWT_SIGNING_KEYS),
    accessTtlSeconds: Math.round(parseDurationMs(config.JWT_ACCESS_TTL) / 1000),
    refreshTtlMs: parseDurationMs(config.REFRESH_TTL),
    appBaseUrl: config.APP_BASE_URL,
    cookieDomain: config.COOKIE_DOMAIN,
    currentTermsVersion: config.TERMS_VERSION,
  });
  const access = createAccessModule({ db, audit, families, clock });
  const healthRecords = createHealthRecordsModule({ db, audit, access, families, clock });

  // `documents` (M5): `boss` aqui só envia (`enqueueScan`); quem consome (`documents.scan`) é o
  // processo "worker" (main/worker.ts, modules.md §4) — não bloqueia o arranque do servidor HTTP.
  const boss = new PgBoss(config.DATABASE_URL);
  boss.on("error", (err: Error) => {
    logger.error({ err }, "pg_boss_error");
  });
  boss.start().catch((err: unknown) => {
    logger.error({ err }, "pg_boss_start_failed");
  });
  const storage = new MinioStorage({
    endpoint: config.S3_ENDPOINT,
    useSSL: config.S3_USE_SSL,
    accessKey: config.S3_ACCESS_KEY,
    secretKey: config.S3_SECRET_KEY,
    region: config.S3_REGION,
    bucket: config.S3_BUCKET_DOCUMENTS,
  });
  void ensureBucketWithRetry(storage, "storage_ensure_bucket_failed");
  const virusScanner = new ClamAvScanner({ host: config.CLAMAV_HOST, port: config.CLAMAV_PORT });
  const documents = createDocumentsModule({
    db,
    audit,
    access,
    clock,
    rateLimiter: rateLimiting.createRateLimiter("documents"),
    storage,
    virusScanner,
    boss,
    maxFileSizeBytes: config.UPLOAD_MAX_BYTES,
    maxFamilyStorageBytes: config.FAMILY_STORAGE_QUOTA_BYTES,
    // BR-CLN-08 (D19): PDF da clínica só visível ao paciente com o exame COMPLETED; `examinations`
    // depende de `documents`, por isso a porta resolve-se tardiamente (como `memberData`).
    releaseGate: { isReleased: (trx, document) => required(late.examinations, "examinations").releaseGate.isReleased(trx, document) },
  });

  late.documents = documents;

  // M6 (plan.md §4): `medications` antes de `prescriptions` — `prescriptions` depende de
  // `medications` pela raiz (modules.md §3.6), nunca o inverso.
  // OP-127: `medications` consulta a origem da receita de um plano por uma porta, com ligação tardia (`prescriptions` depende de `medications`).
  const medications = createMedicationsModule({
    db,
    audit,
    access,
    clock,
    prescriptionOrigin: { isContentReadOnly: (trx, familyId, memberId, prescriptionId) => required(late.prescriptions, "prescriptions").isContentReadOnly(trx, familyId, memberId, prescriptionId) },
  });
  const prescriptions = createPrescriptionsModule({ db, audit, access, medications, documents, clock });
  late.prescriptions = prescriptions;

  // M7 (plan.md §4): `clinics` antes de `appointments`/`examinations` — ambos dependem de
  // `clinics.getBookableClinic` (ClinicLookup, modules.md §2), nunca o inverso.
  // D17/D18 (ADR-020): identidade do Portal da Clínica (`ClinicAccount`) totalmente separada de
  // `auth`/`User` — reutiliza o mesmo valor de configuração `JWT_SIGNING_KEYS`/TTLs, mas com o seu
  // próprio parser/tipo (`parseClinicSigningKeys`, duplicado de `auth`, nunca importado de lá).
  const clinics = createClinicsModule({
    db,
    audit,
    access,
    clock,
    rateLimiter: rateLimiting.createRateLimiter("clinics"),
    clinicMailer: new ClinicSmtpMailer(config.SMTP_URL, config.MAIL_FROM),
    logger,
    clinicSigningKeys: parseClinicSigningKeys(config.JWT_SIGNING_KEYS),
    clinicAccessTtlSeconds: Math.round(parseDurationMs(config.JWT_ACCESS_TTL) / 1000),
    clinicRefreshTtlMs: parseDurationMs(config.REFRESH_TTL),
    cookieDomain: config.COOKIE_DOMAIN,
    // BR-CLN-04: `appointments`/`examinations` dependem de `clinics`, por isso a ocupação resolve-se tardiamente.
    slotOccupancy: {
      countActiveBySlot: async (trx, slotIds) => [
        ...(await required(late.appointments, "appointments").countActiveBySlot(trx, slotIds)),
        ...(await required(late.examinations, "examinations").countScheduledBySlot(trx, slotIds)).map(({ slotId, count }) => ({ slotId, requested: 0, scheduled: count })),
        // M14 P (BR-APT-06/BR-CLN-18): as visitas manuais `SCHEDULED` também ocupam o horário (remover, bloqueios, vagas).
        ...(await required(late.clinicPatients, "clinicPatients").directory.countActiveVisitsBySlot(trx, slotIds)).map(({ slotId, count }) => ({ slotId, requested: 0, scheduled: count })),
      ],
    },
  });
  // MK1 (ADR-037): identidade do portal do profissional (`ProfessionalAccount`) separada de `auth` e de `clinics`; mesma configuração de
  // chaves/TTLs (OP-73), parser e tipos próprios. Não depende de nenhum outro módulo de negócio (só `audit`).
  const professionals = createProfessionalsModule({
    db,
    audit,
    clock,
    logger,
    rateLimiter: rateLimiting.createRateLimiter("professionals"),
    mailer: new ProfessionalSmtpMailer(config.SMTP_URL, config.MAIL_FROM),
    signingKeys: parseProfessionalSigningKeys(config.JWT_SIGNING_KEYS),
    accessTtlSeconds: Math.round(parseDurationMs(config.JWT_ACCESS_TTL) / 1000),
    refreshTtlMs: parseDurationMs(config.REFRESH_TTL),
    cookieDomain: config.COOKIE_DOMAIN,
    appBaseUrl: config.APP_BASE_URL,
    // OP-58: credenciais com armazenamento/antivírus próprios (mesmo bucket e mesmo MinIO, chaves `professional-credentials/*`).
    storage,
    scanQueue: new PgBossCredentialScanQueue(boss),
    maxFileSizeBytes: config.UPLOAD_MAX_BYTES,
    orderRegistry: new OrmedOrderRegistry(config.ORMED_REGISTRY_URL),
  });
  // MK2 (ADR-037, modules.md nota 36(a)): `discovery` lê profissionais SÓ pela porta `ProfessionalCatalog`, aqui ligada à raiz
  // `ProfessionalDirectory` (só `APPROVED`, dados públicos, lido em cada pedido). Sem `AccessPolicy` (dados públicos).
  const discovery = createDiscoveryModule({
    clock,
    rateLimiter: rateLimiting.createRateLimiter("discovery"),
    catalog: {
      listApprovedFacts: (query) => professionals.directory.listApprovedFacts(query),
      getApprovedFacts: (ids) => professionals.directory.getApprovedFacts(ids),
    },
    // MK3 S10 (BR-MKT-61): avaliações verificadas pela porta `ReviewStats`, implementada por `consultations` (ligação tardia).
    reviewStats: {
      forSpecialty: (specialtyId) => required(late.consultations, "consultations").reviewStats.forSpecialty(specialtyId),
      forProfessionals: (ids) => required(late.consultations, "consultations").reviewStats.forProfessionals(ids),
    },
  });
  // MK2 S6 (modules.md nota 36(c)): `messaging` só conhece PORTAS; aqui ligam-se a `access` (ação `MESSAGE_PROFESSIONALS`), à raiz
  // `ProfessionalDirectory` (identidade e estado lidos em cada pedido, sem cache). Alertas/e-mail ao profissional: ver S7 abaixo.
  const messaging = createMessagingModule({
    db,
    audit,
    clock,
    access: {
      assertCanMessage: async (trx, input) => {
        const context = await access.policy.can(trx, { userId: input.userId, platformAdmin: input.platformAdmin, familyId: input.familyId, action: "MESSAGE_PROFESSIONALS", subjectMemberId: input.memberId });
        return { relation: context.relation === "TUTOR_OF" ? "TUTOR_OF" : "SELF" };
      },
    },
    professionals: {
      findIdentities: (ids) => professionals.directory.getConversationIdentities(ids),
      getNotificationEmail: (id) => professionals.directory.getNotificationEmail(id),
    },
    // MK2 S7 (BR-MKT-41): alertas `message.received` por `alerts` (criado mais abaixo: ligação tardia); aviso por e-mail ao profissional
    // enfileirado depois do commit (job `messaging.notify-professional` no worker).
    alerts: {
      raiseMessageReceived: async (trx, input) => {
        await required(late.alerts, "alerts").raiseMessageEvent(trx, input);
      },
      markConversationRead: async (trx, input) => {
        await required(late.alerts, "alerts").markSourceRead(trx, { sourceType: "CONVERSATION", sourceId: input.conversationId });
      },
    },
    noticeQueue: new PgBossProfessionalNoticeQueue(boss),
  });
  // M8 (plan.md §4): `notifications` antes de `alerts` — `alerts` depende de `notifications`
  // pela raiz (modules.md §3 nota 15), nunca o inverso. D19: ambos vêm antes de `examinations`,
  // que dispara `exam.confirmed|rejected|cancelled|results` por uma porta ligada aqui (`alerts`
  // depende de `examinations` só por tipos/consulta — nenhuma aresta nova no grafo).
  const notifications = createNotificationsModule({
    db,
    users,
    clock,
    mailer: new NotificationsSmtpMailer(config.SMTP_URL, config.MAIL_FROM),
    pushSender: new WebPushSender({ publicKey: config.VAPID_PUBLIC_KEY, privateKey: config.VAPID_PRIVATE_KEY, subject: config.VAPID_SUBJECT }),
  });
  const alerts = createAlertsModule({ db, families, notifications, clock });
  late.alerts = alerts;

  const examinations = createExaminationsModule({ db, rateLimiter: rateLimiting.createRateLimiter("examinations"), audit, access, clinics, documents, alerts: { raiseExamEvent: alerts.raiseExamEvent },
    receipts: { findIssuedReceiptIds: (trx, clinicId, kind, bookingIds) => required(late.clinicReceipts, "clinicReceipts").findIssuedReceiptIds(trx, clinicId, kind, bookingIds) },
    // M15 T (BR-CLN-48/49, modules.md §2 nota 27): `ExamReportGenerator` implementada por `clinic-reports` (criado mais abaixo).
    reportGenerator: { generate: (trx, request) => required(late.clinicReports, "clinicReports").generateExamReport(trx, request) },
    // M15 U (BR-CLN-52, modules.md §2 nota 28): `ExamOrderLinker` implementada por `clinic-reports` (criado mais abaixo).
    examOrders: {
      link: (trx, input, context) => required(late.clinicReports, "clinicReports").examOrderLinker.link(trx, input, context),
      release: (trx, examinationId) => required(late.clinicReports, "clinicReports").examOrderLinker.release(trx, examinationId),
      fulfil: (trx, examinationId) => required(late.clinicReports, "clinicReports").examOrderLinker.fulfil(trx, examinationId),
    },
    // Marco B fatia 1 (BR-PRC-01/07, modules.md §3 nota 29): `processes` depende dos factos de `appointments`/`examinations`,
    // por isso o `ProcessLinker` resolve-se tardiamente; os módulos donos nunca importam `processes`.
    processes: {
      open: (trx, input) => required(late.processes, "processes").linker.open(trx, input),
      discard: (trx, input) => required(late.processes, "processes").linker.discard(trx, input),
    },
    clock,
  });
  late.examinations = examinations;

  // D18 (BR-CLN-06/BR-RX-07): `appointments` liga-se a `prescriptions` só aqui, pela sua API
  // pública (`issuePrescriptionForClinic`) — nenhuma aresta nova no grafo de módulos (modules.md
  // §3 notas 16/20; `appointments/application/ports.ts#PrescriptionsPort`). D19: idem para a
  // ocupação de horários `EXAM` (`examinations.countScheduledBySlot`).
  const appointments = createAppointmentsModule({
    db,
    walkInRateLimiter: rateLimiting.createRateLimiter("clinic-walkin"),
    audit,
    access,
    clinics,
    examSlotOccupancy: { countScheduledBySlot: examinations.countScheduledBySlot },
    prescriptions: { issuePrescriptionForClinic: prescriptions.issuePrescriptionForClinic },
    // D20 (ADR-024, BR-CLN-10): paciente por e-mail exato; e-mail inexistente, conta não ACTIVE ou sem
    // membro SELF dão todos `null` (oráculo uniforme). `appointments` não importa `users`/`families`.
    patients: {
      findSelfByEmail: async (trx, email) => {
        const user = await users.byEmail(trx, email);
        if (user?.status !== "ACTIVE") return null;
        const member = await families.findActiveSelfMemberOfUser(trx, user.id);
        return member ? { familyId: member.familyId, memberId: member.id, fullName: user.name } : null;
      },
    },
    // M14 P (BR-CLN-18, modules.md §2 nota 24): `clinic-patients` depende de `appointments` (calendário), por isso a
    // porta resolve-se tardiamente; `appointments` nunca importa `clinic-patients`.
    clinicPatients: {
      resolvePatient: (trx, clinicId, id) => required(late.clinicPatients, "clinicPatients").directory.resolvePatient(trx, clinicId, id),
      ensureLinkedByEmail: (trx, actor, input, context) => required(late.clinicPatients, "clinicPatients").directory.ensureLinkedByEmail(trx, actor, input, context),
      bookVisit: (trx, actor, input, context) => required(late.clinicPatients, "clinicPatients").directory.bookVisit(trx, actor, input, context),
      listVisits: (trx, clinicId, filter) => required(late.clinicPatients, "clinicPatients").directory.listVisits(trx, clinicId, filter),
      cancelVisit: (trx, actor, visitId, note, context) => required(late.clinicPatients, "clinicPatients").directory.cancelVisit(trx, actor, visitId, note, context),
      completeVisit: (trx, actor, visitId, input, context) => required(late.clinicPatients, "clinicPatients").directory.completeVisit(trx, actor, visitId, input, context),
      confirmVisit: (trx, actor, visitId, context) => required(late.clinicPatients, "clinicPatients").directory.confirmVisit(trx, actor, visitId, context),
      arriveVisit: (trx, actor, visitId, context) => required(late.clinicPatients, "clinicPatients").directory.arriveVisit(trx, actor, visitId, context),
      startVisit: (trx, actor, visitId, context) => required(late.clinicPatients, "clinicPatients").directory.startVisit(trx, actor, visitId, context),
      noShowVisit: (trx, actor, visitId, context) => required(late.clinicPatients, "clinicPatients").directory.noShowVisit(trx, actor, visitId, context),
      setVisitFollowUp: (trx, actor, visitId, input, context) => required(late.clinicPatients, "clinicPatients").directory.setVisitFollowUp(trx, actor, visitId, input, context),
      clearVisitFollowUp: (trx, actor, visitId, context) => required(late.clinicPatients, "clinicPatients").directory.clearVisitFollowUp(trx, actor, visitId, context),
      countActiveVisitsBySlot: (trx, slotIds) => required(late.clinicPatients, "clinicPatients").directory.countActiveVisitsBySlot(trx, slotIds),
      findPatientIdsByMembers: (trx, clinicId, memberIds) => required(late.clinicPatients, "clinicPatients").directory.findPatientIdsByMembers(trx, clinicId, memberIds),
    },
    // M14 R (BR-CLN-31): `receiptId` nas marcações concluídas; `clinic-receipts` é criado depois destes módulos.
    receipts: { findIssuedReceiptIds: (trx, clinicId, kind, bookingIds) => required(late.clinicReceipts, "clinicReceipts").findIssuedReceiptIds(trx, clinicId, kind, bookingIds) },
    // M15 S (BR-CLN-42/45, modules.md §2 nota 27): `ConsultationReportFinalizer` & co. implementados por `clinic-reports` (criado
    // mais abaixo); `appointments` nunca o importa. O ator sem `professionalId` (Admin/Gestor) é recusado por quem implementa.
    // Marco B fatia 1 (BR-PRC-01/07): ver a ligação tardia de `examinations` acima.
    processes: {
      open: (trx, input) => required(late.processes, "processes").linker.open(trx, input),
      discard: (trx, input) => required(late.processes, "processes").linker.discard(trx, input),
    },
    // «Concluir ato» (BR-CLN-57, nota 31e): `CompletionReceiptIssuer` implementada por `clinic-receipts` (criado mais abaixo). O ator sem
    // `professionalId` (Admin/Gestor) pode emitir; o Médico é recusado por quem implementa (BR-CLN-39).
    completionReceipts: {
      issue: (trx, actor, kind, bookingId, receipt, context) =>
        required(late.clinicReceipts, "clinicReceipts").issueWithComplete(
          trx,
          { clinicAccountId: actor.clinicAccountId, clinicId: actor.clinicId, role: actor.professionalId ? "CLINIC_DOCTOR" : "CLINIC_MANAGER" },
          kind,
          bookingId,
          receipt,
          context,
        ),
    },
    consultationReports: {
      finalizeWithComplete: (trx, actor, kind, bookingId, report, context) =>
        required(late.clinicReports, "clinicReports").finalizeWithComplete(
          trx,
          { clinicAccountId: actor.clinicAccountId, clinicId: actor.clinicId, role: actor.professionalId ? "CLINIC_DOCTOR" : "CLINIC_MANAGER", ...(actor.professionalId ? { professionalId: actor.professionalId } : {}) },
          kind,
          bookingId,
          report,
          context,
        ),
      statuses: (trx, clinicId, kind, bookingIds) => required(late.clinicReports, "clinicReports").reportStatuses(trx, clinicId, kind, bookingIds),
      sharedAvailability: (trx, bookings) => required(late.clinicReports, "clinicReports").sharedReportAvailability(trx, bookings),
      // M15 U (BR-CLN-51/53, modules.md §2 nota 28): `examOrders` em `complete` e `examOrderCount`, também por `clinic-reports`.
      createExamOrdersWithComplete: (trx, actor, kind, bookingId, examOrders, context) =>
        required(late.clinicReports, "clinicReports").createWithComplete(
          trx,
          { clinicAccountId: actor.clinicAccountId, clinicId: actor.clinicId, role: actor.professionalId ? "CLINIC_DOCTOR" : "CLINIC_MANAGER", ...(actor.professionalId ? { professionalId: actor.professionalId } : {}) },
          kind,
          bookingId,
          examOrders,
          context,
        ),
      examOrderCounts: (trx, clinicId, _kind, bookingIds) => required(late.clinicReports, "clinicReports").examOrderCounts(trx, clinicId, bookingIds),
      appointmentExamOrderCounts: (trx, appointmentIds) => required(late.clinicReports, "clinicReports").appointmentExamOrderCounts(trx, appointmentIds),
    },
    clock,
  });
  late.appointments = appointments;

  // Marco B fatia 1 (ADR-032, modules.md §3 nota 29): `processes` só importa `access`/`audit`; os factos dos atos entram
  // por este adaptador composto (porta `ProcessFacts`) sobre as APIs públicas de `appointments`/`examinations`, e os
  // donos abrem/apagam o processo pelo `ProcessLinker` ligado acima.
  const processes = createProcessesModule({
    db,
    audit,
    access,
    clock,
    facts: {
      getActFacts: async (trx, familyId, refs) => {
        const idsOf = (type: "APPOINTMENT" | "EXAMINATION" | "BOOKING") => refs.filter((ref) => ref.originType === type).map((ref) => ref.originId);
        // MK3 (BR-MKT-55): a marcação é lida de `consultations` (ligação tardia: `consultations` precisa do `ProcessLinker` de `processes`).
        const [appointmentFacts, examinationFacts, bookingFacts] = await Promise.all([
          appointments.getActFacts(trx, familyId, idsOf("APPOINTMENT")),
          examinations.getActFacts(trx, familyId, idsOf("EXAMINATION")),
          required(late.consultations, "consultations").getActFacts(trx, familyId, idsOf("BOOKING")),
        ]);
        return [
          ...bookingFacts.map((entry) => ({ originType: "BOOKING" as const, originId: entry.originId, fact: entry.fact })),
          ...appointmentFacts.map((entry) => ({ originType: "APPOINTMENT" as const, originId: entry.originId, fact: entry.fact })),
          ...examinationFacts.map((entry) => ({ originType: "EXAMINATION" as const, originId: entry.originId, fact: entry.fact })),
        ];
      },
    },
    // BR-PRC-09: log técnico sem dados de saúde (só ids e o tipo da origem).
    onInconsistency: (info) => {
      logger.warn({ processId: info.processId, originType: info.originType }, "process_without_readable_act");
    },
  });
  late.processes = processes;

  // MK3 (ADR-037, modules.md nota 37): `consultations` só conhece PORTAS; aqui ligam-se a `access` (ação `BOOK_PROFESSIONALS`), à raiz
  // `ProfessionalDirectory` (ocupação do horário, factos, instruções de pagamento, identidades), a `users`/`professionals` (guarda
  // de automarcação, só e-mails normalizados), a `processes` (`ProcessLinker`), a `appointments` (consulta gerada) e a `messaging`.
  const consultations = createConsultationsModule({
    db,
    audit,
    clock,
    rateLimiter: rateLimiting.createRateLimiter("consultations"),
    access: {
      assertCanBook: async (trx, input) => {
        const context = await access.policy.can(trx, { userId: input.userId, platformAdmin: input.platformAdmin, familyId: input.familyId, action: "BOOK_PROFESSIONALS", subjectMemberId: input.memberId });
        return { relation: context.relation === "TUTOR_OF" ? "TUTOR_OF" : "SELF" };
      },
    },
    agenda: {
      getBookingFacts: (offerId, slotId) => professionals.directory.getBookingFacts(offerId, slotId),
      reserveSlot: (trx, input) => professionals.directory.reserveSlot(trx, input),
      releaseSlot: (trx, bookingId) => professionals.directory.releaseSlot(trx, bookingId),
      listApprovedOfferIds: async (professionalId) => (await professionals.directory.getApprovedProfile(professionalId))?.offers.map((offer) => offer.id) ?? null,
      listBookableSlots: (professionalId, from, to) => professionals.directory.listBookableSlots(professionalId, from, to),
      readPaymentInstructions: (professionalId) => professionals.directory.readPaymentInstructions(professionalId),
      findIdentities: (ids) => professionals.directory.getConversationIdentities(ids),
      findSpecialties: (ids) => professionals.directory.findSpecialties(ids),
    },
    selfDealing: createSelfDealingGuard({
      professionalEmail: (professionalId) => professionals.directory.getNotificationEmail(professionalId),
      userEmail: async (userId) => (await withTransaction(db, (trx) => users.byId(trx, userId)))?.email ?? null,
    }),
    processes: { open: (trx, input) => processes.linker.open(trx, input) },
    appointments: appointments.familyAppointmentWriter,
    conversations: messaging.lookup,
    // BR-MKT-65: alertas genéricos à família por `alerts` (ligação tardia: `alerts` é criado antes, mas mantém-se o padrão de `messaging`).
    alerts: { raise: async (trx, input) => { await required(late.alerts, "alerts").raiseBookingEvent(trx, input); } },
    notices: new PgBossProfessionalNotices(boss),
    storage,
    scanQueue: new PgBossProofScanQueue(boss),
    // MK4 (BR-MKT-79..81): receita digital — flag lida no arranque; `prescriptions` implementa a porta `PrescriptionIssuer` (sem aresta entre módulos).
    digitalPrescriptionEnabled: config.DIGITAL_PRESCRIPTION_ENABLED,
    prescriptionRateLimiter: rateLimiting.createRateLimiter("record-sharing"),
    prescriptions: {
      issue: async (trx, input, context) =>
        prescriptions.issuePrescriptionForProfessional(trx, { ...input, medications: input.medications.map((m) => ({ ...m })) }, context),
      findIssued: async (trx, bookingId, professionalId) => {
        const found = await prescriptions.getProfessionalPrescription(trx, bookingId, professionalId);
        return found ? { issuedOn: found.issuedOn, notes: found.notes, medications: found.medications, createdAt: found.createdAt } : null;
      },
      findPrescriptionIds: (trx, bookingIds) => prescriptions.findPrescriptionIdsByBookings(trx, bookingIds),
    },
  });
  late.consultations = consultations;

  // MK4 (ADR-037 §8, modules.md nota 38): `record-sharing` só conhece PORTAS; aqui ligam-se a `access` (ação `SHARE_WITH_PROFESSIONALS`), à
  // marcação-âncora (`consultations.shareAnchor`), à identidade do profissional, ao estado do membro e às leituras mínimas dos módulos de
  // saúde (`SharedRecordsReader`, uma só porta; sem `AccessPolicy`: a autorização é a partilha).
  const recordSharing = createRecordSharingModule({
    db,
    audit,
    clock,
    rateLimiter: rateLimiting.createRateLimiter("record-sharing"),
    access: {
      assertCanShare: async (trx, input) => {
        const context = await access.policy.can(trx, { userId: input.userId, platformAdmin: input.platformAdmin, familyId: input.familyId, action: "SHARE_WITH_PROFESSIONALS", subjectMemberId: input.memberId });
        return { relation: context.relation === "TUTOR_OF" ? "TUTOR_OF" : "SELF" };
      },
    },
    anchor: consultations.shareAnchor,
    professionals: { findIdentities: (ids) => professionals.directory.getConversationIdentities(ids) },
    members: { isActive: async (trx, familyId, memberId) => (await families.findMemberById(trx, familyId, memberId))?.status === "ACTIVE" },
    reader: createSharedRecordsReader({
      birthDate: async (trx, familyId, memberId) => (await families.findMemberById(trx, familyId, memberId))?.birthDate ?? null,
      bloodType: (trx, familyId, memberId) => families.getBloodType(trx, familyId, memberId),
      allergies: (trx, familyId, memberId) => healthRecords.listSharedAllergies(trx, familyId, memberId),
      conditions: (trx, familyId, memberId) => healthRecords.listSharedConditions(trx, familyId, memberId),
      activeMedications: (trx, familyId, memberId) => medications.listActivePlansForSharing(trx, familyId, memberId),
      appointments: (trx, familyId, memberId, since) => appointments.listSharedAppointments(trx, familyId, memberId, since),
      examinations: (trx, familyId, memberId, since) => examinations.listSharedExams(trx, familyId, memberId, since),
    }),
    notices: new PgBossShareNotices(boss),
  });

  // D19/ADR-023 (M7c): `recommendations` lê a origem pelas APIs públicas de `appointments`/`examinations`
  // e dispara `recommendation.added` por uma porta ligada à API pública de `alerts`.
  const recommendations = createRecommendationsModule({
    db,
    audit,
    access,
    appointments,
    examinations,
    alerts: { raiseRecommendationAdded: (trx, input) => alerts.raiseRecommendationEvent(trx, input) },
    clock,
  });

  // M14 P (ADR-026, modules.md §2 nota 24): `clinic-patients` não importa módulos de saúde; liga-se a eles só aqui, por portas
  // (`SharedHistoryReader`, `CalendarSource`, ocupação de horários, recomendações) sobre as suas APIs públicas, só leitura.
  const clinicPatients = createClinicPatientsModule({
    db,
    rateLimiter: rateLimiting.createRateLimiter("clinic-patients"),
    audit,
    access,
    clinics,
    clock,
    occupancy: {
      countActiveBySlot: async (trx, slotIds) => [
        ...(await appointments.countActiveBySlot(trx, slotIds)),
        ...(await examinations.countScheduledBySlot(trx, slotIds)).map(({ slotId, count }) => ({ slotId, requested: 0, scheduled: count })),
      ],
    },
    sharedHistory: {
      listActiveMedications: (trx, familyId, memberId) => medications.listActivePlansForSharing(trx, familyId, memberId),
      listExams: (trx, familyId, memberId, since) => examinations.listSharedExams(trx, familyId, memberId, since),
    },
    calendar: {
      listAppointments: (trx, clinicId, window) => appointments.listClinicFacts(trx, clinicId, window),
      listExaminations: (trx, clinicId, window) => examinations.listClinicFacts(trx, clinicId, window),
      listRecentAppointments: (trx, clinicId, limit) => appointments.listClinicFacts(trx, clinicId, {}, limit),
      listRecentExaminations: (trx, clinicId, limit) => examinations.listClinicFacts(trx, clinicId, {}, { limit }),
      listAppointmentsOfMember: (trx, clinicId, familyId, memberId, limit) => appointments.listClinicFacts(trx, clinicId, { familyId, memberId }, limit),
      listExaminationsOfMember: (trx, clinicId, familyId, memberId, limit) => examinations.listClinicFacts(trx, clinicId, { familyId, memberId }, { limit, withResultsCount: true }),
    },
    // M14 Q (BR-CLN-29/30, modules.md §3 nota 25): `ReportSource` — consultas/exames da janela e retornos Vita por tratar.
    reports: {
      listAppointments: (trx, clinicId, window) => appointments.listClinicFacts(trx, clinicId, window),
      listExaminations: (trx, clinicId, window) => examinations.listClinicFacts(trx, clinicId, window),
      listAppointmentFollowUps: (trx, clinicId, until, limit) => appointments.listClinicFollowUps(trx, clinicId, until, limit),
    },
    receipts: { findIssuedReceiptIds: (trx, clinicId, kind, bookingIds) => required(late.clinicReceipts, "clinicReceipts").findIssuedReceiptIds(trx, clinicId, kind, bookingIds) },
    recommendations: { listOfMember: (trx, clinicId, familyId, memberId, limit) => recommendations.listOfMemberForClinic(trx, clinicId, familyId, memberId, limit) },
    sharedLimiter: appointments.walkInRateLimiter,
    linkCodeSecret: config.CLINIC_LINK_CODE_SECRET,
  });
  late.clinicPatients = clinicPatients;

  // M14 R (ADR-026, modules.md §2 nota 26): `clinic-receipts` não importa módulos de saúde nem `families`: a marcação
  // concluída, o consentimento e o perfil/catálogo entram por portas ligadas só aqui.
  const serviceTypeOfSlot = async (trx: Kysely<Database>, clinicId: string, slotId: string | undefined): Promise<{ serviceTypeId?: string }> => {
    const slot = slotId ? (await clinics.findClinicSlotsByIds(trx, clinicId, [slotId]))[0] : undefined;
    return slot?.serviceTypeId ? { serviceTypeId: slot.serviceTypeId } : {};
  };
  const clinicReceipts = createClinicReceiptsModule({
    db,
    audit,
    access,
    rateLimiter: rateLimiting.createRateLimiter("clinic-receipts"),
    clock,
    bookings: {
      find: async (trx, clinicId, kind, bookingId) => {
        if (kind === "VISIT") {
          const visit = await clinicPatients.receiptSource.findVisitFacts(trx, clinicId, bookingId);
          return visit ? { status: visit.status, patientName: visit.patientName, ...(await serviceTypeOfSlot(trx, clinicId, visit.slotId)) } : null;
        }
        const facts = kind === "APPOINTMENT" ? await appointments.findReceiptFacts(trx, clinicId, bookingId) : await examinations.findReceiptFacts(trx, clinicId, bookingId);
        return facts
          ? { status: facts.status, patientName: facts.patientName, vita: { familyId: facts.familyId, memberId: facts.memberId }, ...(await serviceTypeOfSlot(trx, clinicId, facts.slotId)) }
          : null;
      },
    },
    consents: { hasConsent: (trx, clinicId, memberId) => clinicPatients.receiptSource.hasConsent(trx, clinicId, memberId) },
    profile: { get: (trx, clinicId) => clinics.getReceiptProfile(trx, clinicId) },
    services: { find: (trx, clinicId, serviceTypeId) => clinics.findServiceTypeForReceipt(trx, clinicId, serviceTypeId) },
  });
  late.clinicReceipts = clinicReceipts;

  // M15 S/T (ADR-027, modules.md §2 nota 27): `clinic-reports` não importa `auth`, `access`, `families`, módulos de saúde
  // nem `clinic-receipts`: marcação, perfil, profissionais e autorização do paciente entram por portas ligadas só aqui.
  const clinicReports = createClinicReportsModule({
    db,
    audit,
    clock,
    rateLimiter: rateLimiting.createRateLimiter("clinic-reports"),
    bookings: {
      find: async (trx, clinicId, kind, bookingId) => {
        if (kind === "VISIT") {
          const visit = await clinicPatients.reportSource.findVisitFacts(trx, clinicId, bookingId);
          if (!visit) return null;
          const slot = visit.slotId ? (await clinics.findClinicSlotsByIds(trx, clinicId, [visit.slotId]))[0] : undefined;
          return {
            status: visit.status,
            patientName: visit.patientName,
            consultationAt: visit.scheduledAt,
            clinicPatientId: visit.clinicPatientId,
            ...(visit.slotId ? { slotId: visit.slotId } : {}),
            ...(slot?.specialty ? { specialty: slot.specialty } : {}),
            ...(visit.patientBirthDate ? { patientBirthDate: visit.patientBirthDate } : {}),
            ...(visit.arrivedAt ? { arrivedAt: visit.arrivedAt } : {}),
          };
        }
        const facts = await appointments.findReportFacts(trx, clinicId, bookingId);
        if (!facts) return null;
        const clinicPatientId = (await clinicPatients.directory.findPatientIdsByMembers(trx, clinicId, [facts.memberId])).get(facts.memberId);
        const patientBirthDate = clinicPatientId ? await clinicPatients.reportSource.findPatientBirthDate(trx, clinicId, clinicPatientId) : undefined;
        return {
          status: facts.status,
          patientName: facts.patientName,
          consultationAt: facts.scheduledAt,
          ...(facts.specialty ? { specialty: facts.specialty } : {}),
          ...(facts.slotId ? { slotId: facts.slotId } : {}),
          ...(clinicPatientId ? { clinicPatientId } : {}),
          ...(patientBirthDate ? { patientBirthDate } : {}),
          ...(facts.arrivedAt ? { arrivedAt: facts.arrivedAt } : {}),
          // M15 U (BR-CLN-53): só no servidor — a ponte para o paciente e o alerta; nunca sai pela API do portal.
          vitaMember: { familyId: facts.familyId, memberId: facts.memberId },
        };
      },
    },
    // M15 U (BR-CLN-51, modules.md §2 nota 28): serviço `EXAM` do catálogo da clínica; `alerts` entra pela porta `ExamOrderAlerts`.
    services: { find: (trx, clinicId, serviceTypeId) => clinics.findServiceTypeForExamOrder(trx, clinicId, serviceTypeId) },
    orderAlerts: {
      raiseExamOrderAdded: async (trx, input) => {
        await alerts.raiseExamOrderEvent(trx, input);
      },
    },
    familyAppointments: { find: (trx, familyId, memberId, appointmentId) => appointments.findFamilyAppointmentClinic(trx, familyId, memberId, appointmentId) },
    profile: { get: async (trx, clinicId) => ({ issuer: (await clinics.getReceiptProfile(trx, clinicId)).issuer }) },
    professionals: {
      findName: async (trx, clinicId, professionalId) => (await clinics.findClinicProfessional(trx, clinicId, professionalId))?.name ?? null,
      professionalOfSlot: async (trx, clinicId, slotId) => {
        const slot = (await clinics.findClinicSlotsByIds(trx, clinicId, [slotId]))[0];
        if (!slot) return null;
        const name = slot.professionalId ? ((await clinics.findClinicProfessional(trx, clinicId, slot.professionalId))?.name ?? null) : null;
        return { professionalId: slot.professionalId ?? null, name };
      },
    },
    // authorization.md §6.6: só SELF adulto ou TUTOR_OF (`VIEW_CONSULTATION_REPORT`); a decisão é da `AccessPolicy`.
    patientAccess: {
      assertCanReadReport: async (trx, actor, familyId, memberId) => {
        const decision = await access.policy.can(trx, { userId: actor.userId, platformAdmin: actor.platformAdmin, familyId, action: "VIEW_CONSULTATION_REPORT", subjectMemberId: memberId });
        return { relation: decision.relation === "TUTOR_OF" ? "TUTOR_OF" : "SELF" };
      },
      // authorization.md §6.7: pedido de exame, só SELF adulto ou TUTOR_OF (`VIEW_EXAM_ORDERS`).
      assertCanViewExamOrders: async (trx, actor, familyId, memberId) => {
        const decision = await access.policy.can(trx, { userId: actor.userId, platformAdmin: actor.platformAdmin, familyId, action: "VIEW_EXAM_ORDERS", subjectMemberId: memberId });
        return { relation: decision.relation === "TUTOR_OF" ? "TUTOR_OF" : "SELF" };
      },
    },
  });
  late.clinicReports = clinicReports;

  // M9 (plan.md §4): `reports` lê pelas APIs públicas dos módulos dono (modules.md §2); cada
  // leitura aplica a sua `AccessPolicy` e auditoria, por isso reports não decide permissões.
  const reports = createReportsModule({
    clock,
    rateLimiter: rateLimiting.createRateLimiter("reports"),
    // M17 (modules.md nota 40): portas extra do Resumo de saúde — alertas (contagens), `AccessPolicy` (só `sourceIds`),
    // fuso efetivo do membro e auditoria `REPORT_VIEW` (sem dados de saúde, audit.md §3).
    summary: {
      alerts: (actor, familyId, memberId, query) => alerts.reads.memberAlertsSummary(actor.userId, familyId, memberId, query),
      canWrite: async (actor, familyId, memberId, category, action) => {
        try {
          await withTransaction(db, (trx) => access.policy.can(trx, { userId: actor.userId, platformAdmin: actor.platformAdmin, familyId, action, subjectMemberId: memberId, category }));
          return true;
        } catch {
          return false;
        }
      },
      timezone: (familyId, memberId) => withTransaction(db, (trx) => access.getEffectiveTimezone(trx, familyId, memberId)),
      auditView: (actor, familyId, memberId, kind, context) =>
        withTransaction(db, (trx) =>
          audit.record(trx, {
            occurredAt: clock.now(),
            actorType: "USER",
            actorUserId: actor.userId,
            action: "REPORT_VIEW",
            resourceType: "HealthSummary",
            resourceId: memberId,
            familyId,
            subjectMemberId: memberId,
            result: "SUCCESS",
            requestId: context.requestId,
            ...(context.ip !== undefined ? { ip: context.ip } : {}),
            ...(context.userAgent !== undefined ? { userAgent: context.userAgent } : {}),
            metadata: { kind },
          }),
        ),
    },
    sources: {
      listMembers: families.reads.listMembers,
      bloodType: healthRecords.reads.bloodType,
      allergies: healthRecords.reads.allergies,
      conditions: healthRecords.reads.conditions,
      prescriptions: prescriptions.reads.prescriptions,
      plans: medications.reads.plans,
      doses: medications.reads.doses,
      adherence: medications.reads.adherence,
      appointments: appointments.reads.appointments,
      examinations: examinations.reads.examinations,
    },
  });

  // M18 (ADR-039, modules.md nota 40): `ai-assistant` só conhece PORTAS; aqui ligam-se a `access` (ação `USE_AI_ASSISTANT`), ao membro (faixa etária e condições
  // ativas, só com `includeContext`), ao Resumo de saúde de `reports` (minimizado pelo módulo) e ao catálogo `HEALTH` de `professionals`. Só se monta com a flag
  // ligada (BR-AI-14); desligada, as rotas `ai` não existem (404). A chamada ao fornecedor de IA vive no dispositivo: o servidor nunca a vê.
  const aiAssistant = config.AI_ASSISTANT_ENABLED
    ? createAiAssistantModule({
        db,
        audit,
        clock,
        rateLimiter: rateLimiting.createRateLimiter("ai-assistant"),
        sessionSecret: config.AI_SESSION_SECRET,
        access: {
          assertCanUse: async (trx, input) => {
            const context = await access.policy.can(trx, { userId: input.userId, platformAdmin: input.platformAdmin, familyId: input.familyId, action: "USE_AI_ASSISTANT", subjectMemberId: input.memberId });
            return { relation: context.relation === "TUTOR_OF" ? "TUTOR_OF" : "SELF" };
          },
        },
        members: {
          facts: async (trx, familyId, memberId) => {
            const member = await families.findMemberById(trx, familyId, memberId);
            if (!member) return null;
            const conditions = await healthRecords.listSharedConditions(trx, familyId, memberId);
            return { birthDate: member.birthDate, active: member.status === "ACTIVE", activeConditions: conditions.filter((c) => c.until === null).map((c) => c.name) };
          },
        },
        summary: {
          facts: async (actor, familyId, memberId, query, context) => {
            const summary = (await reports.reads.memberHealthSummary(actor, familyId, memberId, query, context)) as Record<string, unknown>;
            return { from: (summary.period as { from: string }).from, facts: summaryFacts(summary) };
          },
        },
        specialties: { listAllowed: () => professionals.directory.listHealthSpecialties() },
      })
    : null;

  // ADR-040: definições (serviços e modelos de IA), suporte/avisos e backups.
  const platformSettings = createPlatformSettingsModule({ db, audit, clock, aiAssistantAvailable: config.AI_ASSISTANT_ENABLED });
  const support = createSupportModule({
    db,
    audit,
    clock,
    users: { findBriefs: users.findBriefs, listActiveNonAdminIds: users.listActiveNonAdminIds },
    families: { listUserIdsByMembership: families.listUserIdsByMembership },
  });
  const backups = createBackupsModule({ db, audit, clock });

  const admin = createAdminModule({
    db,
    users,
    auth,
    clinics,
    families: { countFamiliesOfUser: families.countFamiliesOfUser },
    audit,
    clock,
    currentTermsVersion: config.TERMS_VERSION,
  });

  // M9: `lifecycle` (exportação de dados) lê pelas mesmas APIs públicas; o pacote vai para o
  // bucket de exportações (`S3_BUCKET_EXPORTS`), à parte dos documentos.
  const exportsStorage = new MinioStorage({
    endpoint: config.S3_ENDPOINT,
    useSSL: config.S3_USE_SSL,
    accessKey: config.S3_ACCESS_KEY,
    secretKey: config.S3_SECRET_KEY,
    region: config.S3_REGION,
    bucket: config.S3_BUCKET_EXPORTS,
  });
  void ensureBucketWithRetry(exportsStorage, "exports_storage_ensure_bucket_failed");
  const lifecycle = createLifecycleModule({
    db,
    audit,
    clock,
    storage: exportsStorage,
    mailer: new FamiliesSmtpMailer(config.SMTP_URL, config.MAIL_FROM),
    onBuildError: (err, exportId) => {
      logger.error({ err, exportId }, "export_build_failed");
    },
    onNotifyError: (err) => {
      logger.error({ err }, "lifecycle_notify_failed");
    },
    account: {
      verifyPassword: auth.verifyPassword,
      leaveFamily: (userId, familyId, context) => families.actions.leaveFamily(userId, familyId, context),
      deleteFamily: (userId, familyId, context) => families.actions.deleteFamily(userId, familyId, context),
      deleteAccount: users.deleteAccount,
      anonymizeAudit: audit.anonymizeUser,
    },
    sources: {
      account: async (userId) => {
        const user = await users.byId(db, userId);
        return user ? { name: user.name, email: user.email, birthDate: user.birthDate, timezone: user.timezone } : null;
      },
      listFamilies: families.reads.listFamilies,
      listMembers: families.reads.listMembers,
      bloodType: healthRecords.reads.bloodType,
      allergies: healthRecords.reads.allergies,
      conditions: healthRecords.reads.conditions,
      prescriptions: prescriptions.reads.prescriptions,
      plans: medications.reads.plans,
      doses: medications.reads.doses,
      appointments: appointments.reads.appointments,
      examinations: examinations.reads.examinations,
      // M15 S (BR-CLN-50): o relatório partilhado das consultas Vita do titular entra na exportação.
      consultationReport: async (actor, familyId, memberId, appointmentId, context) => ({ ...(await clinicReports.reads.familyReport(actor, familyId, memberId, appointmentId, context)) }),
      // M15 U (BR-CLN-56): os pedidos de exame não cancelados do titular/tutor entram na exportação.
      examOrders: async (actor, familyId, memberId) => (await clinicReports.reads.familyExamOrders(actor, familyId, memberId)).map((order) => ({ ...order })),
      // MK2 (BR-MKT-45): as conversas do titular/tutor com profissionais entram na exportação (porta opcional, sem acoplar módulos).
      conversations: async (actor, familyId, memberId) => messaging.reads.conversations(actor, familyId, memberId),
      // MK3 (BR-MKT-64): as marcações do titular/tutor entram na exportação (porta opcional, sem acoplar módulos).
      bookings: async (actor, familyId, memberId) => required(late.consultations, "consultations").reads.bookings(actor, familyId, memberId),
      // MK4 (BR-MKT-76): as partilhas do titular/tutor entram na exportação (porta opcional, sem acoplar módulos).
      recordShares: async (actor, familyId, memberId) => recordSharing.reads.recordShares(actor, familyId, memberId),
      documents: documents.reads.list,
      downloadDocument: documents.reads.download,
    },
  });

  late.lifecycle = lifecycle;

  function registerHealthRoutes(router: Router): void {
    router.get("/health", (_req, res) => {
      res.json({ status: "ok" });
    });
    router.get(
      "/health/ready",
      asyncHandler(async (_req, res, next) => {
        const healthy = await checkConnection(pool);
        if (!healthy) {
          next(new ServiceUnavailableError({ detail: "Base de dados indisponível." }));
          return;
        }
        if (!(await rateLimiting.ping())) {
          next(new ServiceUnavailableError({ detail: "Serviço de limites indisponível." }));
          return;
        }
        res.json({ status: "ok" });
      }),
    );
  }

  const metrics = createMetrics();

  // D17/D18 (ADR-020): `/clinic-portal/*` usa um SEGUNDO ator (`ClinicActorInfo`), nunca o de
  // `User` — `createApp` só tem UM slot de `actorContextMiddleware`; aqui compõem-se os dois
  // (primeiro o de `auth`, depois o de `clinics`) porque cada pedido só preenche um dos dois
  // `req.authSubject`/`req.clinicAuthSubject` (esquemas de segurança distintos no contrato), nunca
  // os dois ao mesmo tempo — nenhuma rota de negócio lê o ator "errado" (ADR-020).
  const actorContextMiddleware: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    auth.actorContextMiddleware(req, res, (err?: unknown) => {
      if (err) {
        next(err);
        return;
      }
      clinics.clinicActorContextMiddleware(req, res, (clinicErr?: unknown) => {
        if (clinicErr) {
          next(clinicErr);
          return;
        }
        // MK1: terceiro ator (`/professional-portal/*`); cada pedido só preenche um dos três `*AuthSubject`.
        professionals.actorContextMiddleware(req, res, next);
      });
    });
  };

  const app = createApp({
    openApiSpecPath: OPENAPI_SPEC_PATH,
    logger,
    trustProxy: config.TRUST_PROXY,
    maxUploadBytes: config.UPLOAD_MAX_BYTES,
    securityHandlers: { ...auth.securityHandlers, ...clinics.clinicSecurityHandlers, ...professionals.securityHandlers },
    actorContextMiddleware,
    metrics: { middleware: metrics.httpMiddleware, handler: metrics.handler },
    registerHealthRoutes,
    registerRoutes: (router) => {
      // ADR-040: guarda de papéis e portão de serviços ANTES de todos os routers.
      router.use("/admin", admin.guard);
      router.use(platformSettings.serviceGate);
      router.use(platformSettings.router);
      router.use(support.router);
      router.use(support.adminRouter);
      router.use(backups.router);
      router.use(admin.adminsRouter);
      router.use(users.router);
      router.use(auth.router);
      router.use(auth.adminRouter);
      router.use(families.router);
      router.use(access.router);
      router.use(healthRecords.router);
      router.use(documents.router);
      router.use(medications.router);
      router.use(prescriptions.router);
      router.use(clinics.router);
      router.use(clinics.adminRouter);
      router.use(clinics.clinicPortalRouter);
      router.use(professionals.router);
      router.use(discovery.router);
      router.use(messaging.router);
      router.use(messaging.professionalRouter);
      router.use(messaging.adminRouter);
      router.use(consultations.familyRouter);
      router.use(consultations.professionalRouter);
      router.use(consultations.adminRouter);
      router.use(recordSharing.familyRouter);
      router.use(recordSharing.professionalRouter);
      if (aiAssistant) router.use(aiAssistant.router);
      router.use(appointments.router);
      router.use(appointments.clinicPortalRouter);
      router.use(examinations.router);
      router.use(examinations.clinicPortalRouter);
      router.use(recommendations.router);
      router.use(recommendations.clinicPortalRouter);
      router.use(processes.router);
      router.use(processes.clinicPortalRouter);
      router.use(clinicPatients.router);
      router.use(clinicPatients.clinicPortalRouter);
      router.use(clinicReceipts.router);
      router.use(clinicReceipts.clinicPortalRouter);
      router.use(clinicReports.router);
      router.use(clinicReports.clinicPortalRouter);
      router.use(audit.clinicPortalRouter);
      router.use(notifications.router);
      router.use(alerts.router);
      router.use(reports.router);
      router.use(admin.router);
      router.use(lifecycle.router);
    },
  });

  // Guarda de Content-Length à frente da app: tem de correr antes do multer do validador (que lê o corpo para memória).
  const front = express();
  front.use(createProofUploadGuard({ maxFileBytes: config.UPLOAD_MAX_BYTES }));
  front.use(app);
  const server = front.listen(config.PORT, () => {
    logger.info({ port: config.PORT, env: config.NODE_ENV }, "api_started");
  });

  function shutdown(signal: string): void {
    logger.info({ signal }, "api_shutting_down");
    server.close(() => {
      boss
        .stop()
        .catch((err: unknown) => {
          logger.error({ err }, "pg_boss_stop_failed");
        })
        .finally(() => {
          rateLimiting.close().catch((err: unknown) => {
            logger.error({ err }, "rate_limit_close_failed");
          });
          pool
            .end()
            .catch((err: unknown) => {
              logger.error({ err }, "pool_close_failed");
            })
            .finally(() => process.exit(0));
        });
    });
  }

  process.on("SIGTERM", () => {
    shutdown("SIGTERM");
  });
  process.on("SIGINT", () => {
    shutdown("SIGINT");
  });
}

main();
