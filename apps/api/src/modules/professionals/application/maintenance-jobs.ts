// Jobs diários de `professionals` (modules.md nota 35 f; idempotentes; handlers chamados só pela `infrastructure`):
// `expire-credentials` (BR-MKT-21), `generate-slots` (BR-MKT-25: janela rolante de 8 semanas) e `cleanup` (tokens/sessões expirados e
// credenciais que ficaram sem antivírus). Cada profissional é tratado na SUA transação, com `FOR UPDATE` (serializa com decisões do admin e
// com escritas do próprio); uma falha num profissional não pára os restantes. Auditoria: UMA entrada `SYSTEM` por execução, só contagens.
import type { Clock } from "../../../platform/clock/index.js";
import { newId } from "../../../platform/ids/index.js";
import type { Logger } from "../../../platform/logger/index.js";
import { addGeneration, emptyGeneration, type GenerationCounts } from "../domain/schedule.js";
import { failsByExpiry } from "../domain/requirements.js";
import { EXPIRY_REASON, expireTransition } from "../domain/validation-status.js";
import { computeMissing } from "./profile.js";
import { isActivePhysician, selectExactMember } from "../domain/order.js";
import type { OrderAlertReason, OrderRegistry, AuditPort, CredentialScanQueue, MaintenanceRepository, ProfessionalProfileRepository, ScheduleRuleRepository, SlotRepository, TimeOffRepository, ValidationCaseRepository, WithTransaction } from "./ports.js";
import { reconcileSchedule } from "./schedule-sync.js";

export interface MaintenanceJobsDeps<Trx> {
  withTransaction: WithTransaction<Trx>;
  clock: Clock;
  logger: Logger;
  audit: AuditPort<Trx>;
  profileRepo: ProfessionalProfileRepository<Trx>;
  validationCaseRepo: ValidationCaseRepository<Trx>;
  scheduleRuleRepo: ScheduleRuleRepository<Trx>;
  timeOffRepo: TimeOffRepository<Trx>;
  slotRepo: SlotRepository<Trx>;
  maintenanceRepo: MaintenanceRepository<Trx>;
  scanQueue: CredentialScanQueue;
  /** Só o job `revalidate-order` a usa (ADR-042). */
  orderRegistry?: OrderRegistry;
}

const jobRequestId = (name: string, now: Date): string => `job:professionals.${name}:${now.toISOString()}`;

/** BR-MKT-21: `APPROVED` cujo BR-MKT-16 deixou de estar satisfeito POR CADUCIDADE ⇒ `NEEDS_INFO` + `ValidationCase EXPIRED` (SYSTEM). */
export function createExpireCredentialsUseCase<Trx>(deps: MaintenanceJobsDeps<Trx>) {
  return async function expireCredentials(): Promise<{ expired: number }> {
    const now = deps.clock.now();
    const ids = await deps.withTransaction((trx) => deps.profileRepo.listIdsByStatus(trx, "APPROVED"));
    let expired = 0;
    for (const id of ids) {
      try {
        const done = await deps.withTransaction(async (trx) => {
          const record = await deps.profileRepo.findByIdForUpdate(trx, id);
          if (record?.validationStatus !== "APPROVED") return false; // mudou entretanto (ex. suspensão): nada a fazer
          if (!failsByExpiry(await computeMissing(deps, trx, record))) return false;
          const transition = expireTransition(record.validationStatus);
          await deps.profileRepo.updateStatus(trx, id, { validationStatus: transition.to, statusReason: EXPIRY_REASON, statusChangedAt: now }, now);
          await deps.validationCaseRepo.insert(trx, { id: newId(), professionalId: id, action: transition.action, fromStatus: transition.from, toStatus: transition.to, actor: transition.actor, reason: EXPIRY_REASON, createdAt: now });
          return true;
        });
        if (done) expired += 1;
      } catch (err) {
        deps.logger.error({ err, professionalId: id }, "professionals_expire_credentials_failed");
      }
    }
    await deps.withTransaction((trx) =>
      deps.audit.record(trx, { occurredAt: now, actorType: "SYSTEM", action: "PROFESSIONAL_CREDENTIAL_EXPIRED", resourceType: "Professional", result: "SUCCESS", requestId: jobRequestId("expire-credentials", now), metadata: { count: expired } }),
    );
    return { expired };
  };
}

/** BR-MKT-25: mantém a janela rolante de 8 semanas de todos os `APPROVED` com regras ativas (idempotente: repetir não duplica). */
export function createGenerateSlotsUseCase<Trx>(deps: MaintenanceJobsDeps<Trx>) {
  return async function generateSlots(): Promise<GenerationCounts & { professionals: number }> {
    const now = deps.clock.now();
    const ids = await deps.withTransaction((trx) => deps.scheduleRuleRepo.listApprovedProfessionalIdsWithActiveRules(trx));
    let total = emptyGeneration();
    let professionals = 0;
    for (const id of ids) {
      try {
        const counts = await deps.withTransaction(async (trx) => {
          const record = await deps.profileRepo.findByIdForUpdate(trx, id);
          if (record?.validationStatus !== "APPROVED") return emptyGeneration();
          return reconcileSchedule(deps, trx, id, true, now);
        });
        total = addGeneration(total, counts);
        professionals += 1;
      } catch (err) {
        deps.logger.error({ err, professionalId: id }, "professionals_generate_slots_failed");
      }
    }
    await deps.withTransaction((trx) =>
      deps.audit.record(trx, {
        occurredAt: now,
        actorType: "SYSTEM",
        action: "PROFESSIONAL_SCHEDULE_GENERATE",
        resourceType: "Professional",
        result: "SUCCESS",
        requestId: jobRequestId("generate-slots", now),
        metadata: { professionals, created: total.created, removed: total.removed, skippedOverlap: total.skippedOverlap, skippedTimeOff: total.skippedTimeOff },
      }),
    );
    return { ...total, professionals };
  };
}

/** Reconfirma-se a inscrição a cada 30 dias; ≤ 20 por execução (a consulta pública da Ordem tem limite de 30 pedidos/min). */
export const ORDER_REVALIDATION_DAYS = 30;
const ORDER_REVALIDATION_BATCH = 20;
/** Sem resposta da Ordem há mais de 30 + 7 dias desde a última reconfirmação ⇒ ocorrência `NO_RESPONSE`. */
const ORDER_NO_RESPONSE_GRACE_DAYS = 7;
export const ORDER_LAPSED_REASON = "A inscrição na Ordem dos Médicos já não está em vigor.";

/**
 * ADR-042 (OP-152): reconsulta a Ordem para os `APPROVED` validados por ela. Inscrição em vigor ⇒ `order_checked_at`; membro encontrado mas
 * já não `inscrito` ⇒ `NEEDS_INFO` (+ `ValidationCase EXPIRED`, SYSTEM) e os dados da Ordem são apagados (passa à via manual, com documentos).
 * Sem resposta (registo indisponível há mais de 7 dias além do prazo) ou n.º que já não aparece ⇒ o perfil NÃO é cancelado: fica uma ocorrência
 * (`order_alert_*`) à vista do admin para intervenção manual, e volta a tentar-se amanhã. Uma reconfirmação bem-sucedida apaga a ocorrência.
 */
export function createRevalidateOrderUseCase<Trx>(deps: MaintenanceJobsDeps<Trx>) {
  return async function revalidateOrder(): Promise<{ checked: number; lapsed: number; flagged: number }> {
    const registry = deps.orderRegistry;
    if (!registry) return { checked: 0, lapsed: 0, flagged: 0 };
    const now = deps.clock.now();
    const before = new Date(now.getTime() - ORDER_REVALIDATION_DAYS * 24 * 3600 * 1000);
    const overdueBefore = new Date(now.getTime() - (ORDER_REVALIDATION_DAYS + ORDER_NO_RESPONSE_GRACE_DAYS) * 24 * 3600 * 1000);
    const ids = await deps.withTransaction((trx) => deps.maintenanceRepo.listOrderRevalidationCandidates(trx, before, ORDER_REVALIDATION_BATCH));
    let checked = 0;
    let lapsed = 0;
    let flagged = 0;
    let registryDown = false;
    const flag = async (id: string, reason: OrderAlertReason): Promise<void> => {
      await deps.withTransaction(async (trx) => {
        const record = await deps.profileRepo.findByIdForUpdate(trx, id);
        if (record?.validationStatus !== "APPROVED" || record.orderNumber === null) return;
        if (record.orderAlertReason !== reason) flagged += 1;
        await deps.profileRepo.setOrderAlert(trx, id, reason, now);
      });
    };
    for (const id of ids) {
      try {
        const record = await deps.withTransaction((trx) => deps.profileRepo.findById(trx, id));
        const orderNumber = record?.orderNumber;
        if (!record || !orderNumber) continue;
        let member: ReturnType<typeof selectExactMember> = null;
        if (!registryDown) {
          try {
            // Consulta fora da transação (rede); o estado volta a confirmar-se com o bloqueio.
            member = selectExactMember(await registry.findByOrderNumber(orderNumber), orderNumber);
          } catch (err) {
            // Sem resposta: não se insiste nos restantes (limite da Ordem) e nunca se cancela por isto.
            registryDown = true;
            deps.logger.error({ err }, "professionals_revalidate_order_unavailable");
          }
        }
        if (registryDown) {
          // Só vira ocorrência quando a reconfirmação já vai muito atrasada (falha transitória não incomoda o admin).
          const last = record.orderCheckedAt ?? record.orderVerifiedAt;
          if (last && last < overdueBefore) await flag(id, "NO_RESPONSE");
          continue;
        }
        if (!member) {
          // O n.º já não aparece: não se cancela (pode ser falha da fonte); fica para intervenção manual do admin.
          await flag(id, "NOT_FOUND");
          continue;
        }
        const inForce = isActivePhysician(member);
        const done = await deps.withTransaction(async (trx) => {
          const current = await deps.profileRepo.findByIdForUpdate(trx, id);
          if (current?.validationStatus !== "APPROVED" || current.orderNumber !== orderNumber) return null;
          if (inForce) {
            await deps.profileRepo.markOrderChecked(trx, id, now); // também apaga uma ocorrência anterior
            return "checked" as const;
          }
          const transition = expireTransition(current.validationStatus);
          await deps.profileRepo.clearOrderValidation(trx, id, now);
          await deps.profileRepo.updateStatus(trx, id, { validationStatus: transition.to, statusReason: ORDER_LAPSED_REASON, statusChangedAt: now }, now);
          await deps.validationCaseRepo.insert(trx, { id: newId(), professionalId: id, action: transition.action, fromStatus: transition.from, toStatus: transition.to, actor: transition.actor, reason: ORDER_LAPSED_REASON, createdAt: now });
          return "lapsed" as const;
        });
        if (done === "checked") checked += 1;
        if (done === "lapsed") lapsed += 1;
      } catch (err) {
        deps.logger.error({ err, professionalId: id }, "professionals_revalidate_order_failed");
      }
    }
    await deps.withTransaction((trx) =>
      deps.audit.record(trx, { occurredAt: now, actorType: "SYSTEM", action: "PROFESSIONAL_ORDER_REVALIDATE", resourceType: "Professional", result: "SUCCESS", requestId: jobRequestId("revalidate-order", now), metadata: { checked, lapsed, flagged } }),
    );
    return { checked, lapsed, flagged };
  };
}

const RETENTION_DAYS = 7;
/** Uma credencial `PENDING` há mais de 10 min perdeu o job de antivírus (fila indisponível/worker em baixo): volta a enfileirar-se. */
const STALE_PENDING_MS = 10 * 60 * 1000;

export function createCleanupUseCase<Trx>(deps: MaintenanceJobsDeps<Trx>) {
  return async function cleanup(): Promise<{ tokens: number; sessions: number; rescans: number }> {
    const now = deps.clock.now();
    const before = new Date(now.getTime() - RETENTION_DAYS * 24 * 3600 * 1000);
    const { tokens, sessions, stale } = await deps.withTransaction(async (trx) => ({
      tokens: await deps.maintenanceRepo.deleteExpiredAuthTokens(trx, before),
      sessions: await deps.maintenanceRepo.deleteExpiredSessions(trx, before),
      stale: await deps.maintenanceRepo.listStalePendingCredentialIds(trx, new Date(now.getTime() - STALE_PENDING_MS)),
    }));
    for (const credentialId of stale) await deps.scanQueue.enqueueScan({ credentialId });
    return { tokens, sessions, rescans: stale.length };
  };
}
