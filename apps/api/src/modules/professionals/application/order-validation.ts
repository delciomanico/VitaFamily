// Validação automática pela Ordem dos Médicos (UC-MKT-63, BR-MKT-82/83, ADR-042). A consulta externa corre FORA da transação (não segura a
// linha do profissional durante a rede); a decisão e a escrita correm numa transação única com `FOR UPDATE`, que volta a confirmar o estado.
// Nunca se audita nem regista o n.º de Ordem nem o nome (só o resultado).
import { ConflictError, RateLimitedError, ValidationError } from "../../../platform/errors/index.js";
import { newId } from "../../../platform/ids/index.js";
import { auditContextFields } from "../../audit/index.js";
import {
  isActivePhysician,
  nameMatches,
  normalizeOrderNumber,
  orderValidationError,
  selectExactMember,
  specialtyNamesOf,
} from "../domain/order.js";
import { isCredentialExpired } from "../domain/requirements.js";
import { luandaToday } from "../domain/schedule.js";
import { charLength } from "../domain/text.js";
import { orderApprovalTransition } from "../domain/validation-status.js";
import { NotFoundError } from "../../../platform/errors/index.js";
import type { ProfessionalsDeps, RequestContext } from "./ports.js";
import { buildView, type ProfessionalActor, type ProfessionalProfileView } from "./profile.js";

/** 5 tentativas/hora por conta: cada uma gasta um pedido ao site da Ordem (30/min por origem). */
const ORDER_RATE_LIMIT = { max: 5, windowMs: 60 * 60 * 1000 };

export interface OrderValidationInput {
  orderNumber: unknown;
  fullName: unknown;
  city: unknown;
}

function text(value: unknown, field: string, min: number, max: number): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  const length = charLength(trimmed);
  if (length < min || length > max) {
    throw new ValidationError([{ field, message: `entre ${String(min)} e ${String(max)} caracteres` }], { detail: "Dados inválidos." });
  }
  return trimmed;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "23505";
}

export function createValidateByOrderUseCase<Trx>(deps: ProfessionalsDeps<Trx>) {
  return async function validateByOrder(
    actor: ProfessionalActor,
    input: OrderValidationInput,
    context: RequestContext,
  ): Promise<ProfessionalProfileView> {
    const orderNumber = normalizeOrderNumber(input.orderNumber);
    const fullName = text(input.fullName, "fullName", 3, 120);
    const city = text(input.city, "city", 2, 80);

    const decision = await deps.rateLimiter.consume({ rule: "order-validation", subject: actor.professionalAccountId }, ORDER_RATE_LIMIT);
    if (!decision.allowed) {
      throw new RateLimitedError(decision.retryAfterMs, { detail: "Demasiadas tentativas; tente mais tarde ou use a validação manual." });
    }

    // Segundo fator (ADR-042): o n.º e o nome são públicos; exige-se um documento de identificação já enviado e sem vírus, que o admin pode conferir.
    // Só diz respeito à própria conta (não revela nada sobre a Ordem), por isso a mensagem pode ser específica.
    const credentials = await deps.withTransaction((trx) => deps.profileRepo.listCredentialSummaries(trx, actor.professionalId));
    const today = luandaToday(deps.clock.now());
    const identity = credentials.filter((c) => c.kind === "IDENTITY");
    if (!identity.some((c) => c.scanStatus === "CLEAN" && !isCredentialExpired(c.validUntil, today))) {
      const code = identity.some((c) => c.scanStatus === "PENDING") ? "CREDENTIAL_SCAN_PENDING" : "CREDENTIAL_IDENTITY";
      throw new ValidationError([{ field: "requirements", message: code }], { detail: "Envie primeiro o documento de identificação." });
    }

    // Estado errado falha antes de gastar um pedido externo.
    const current = await deps.withTransaction((trx) => deps.profileRepo.findById(trx, actor.professionalId));
    if (!current) throw new NotFoundError();
    orderApprovalTransition(current.validationStatus);

    const member = selectExactMember(await deps.orderRegistry.findByOrderNumber(orderNumber), orderNumber);
    if (!member || !isActivePhysician(member) || !nameMatches(fullName, member.name)) {
      throw orderValidationError("orderNumber");
    }
    const displayName = member.name.replace(/\s+/g, " ").trim().slice(0, 120);
    const now = deps.clock.now();

    try {
      return await deps.withTransaction(async (trx) => {
        const record = await deps.profileRepo.findByIdForUpdate(trx, actor.professionalId);
        if (!record) throw new NotFoundError();
        const transition = orderApprovalTransition(record.validationStatus);
        if (await deps.profileRepo.orderNumberTaken(trx, orderNumber)) {
          throw new ConflictError({ detail: "Este n.º de Ordem já está ligado a outra conta." });
        }

        // Especialidades do registo; as que faltam no catálogo criam-se `HEALTH` (a Ordem é a fonte). Inativas não se ligam.
        const specialtyIds: string[] = [];
        let created = 0;
        for (const name of specialtyNamesOf(member)) {
          const existing = await deps.specialtyRepo.findByNameLower(trx, name);
          if (existing) {
            if (existing.active) specialtyIds.push(existing.id);
            continue;
          }
          const inserted = await deps.specialtyRepo.insert(trx, { id: newId(), name, category: "HEALTH", createdAt: now });
          const row = inserted ?? (await deps.specialtyRepo.findByNameLower(trx, name));
          if (row?.active) {
            specialtyIds.push(row.id);
            if (inserted) created += 1;
          }
        }
        if (specialtyIds.length === 0) {
          throw new ConflictError({ detail: "Não foi possível associar uma especialidade; use a validação manual." });
        }

        await deps.profileRepo.replaceSpecialties(trx, record.id, specialtyIds);
        await deps.profileRepo.applyOrderValidation(trx, record.id, { displayName, city, orderNumber, orderRegion: member.region, verifiedAt: now }, now);
        await deps.profileRepo.updateStatus(trx, record.id, { validationStatus: transition.to, statusReason: null, statusChangedAt: now, submittedAt: now, approvedAt: record.approvedAt ?? now }, now);
        await deps.validationCaseRepo.insert(trx, {
          id: newId(),
          professionalId: record.id,
          action: transition.action,
          fromStatus: transition.from,
          toStatus: transition.to,
          actor: transition.actor,
          reason: null,
          createdAt: now,
        });
        await deps.audit.record(trx, {
          occurredAt: now,
          actorType: "PROFESSIONAL_ACCOUNT",
          actorProfessionalAccountId: actor.professionalAccountId,
          action: "PROFESSIONAL_ORDER_VALIDATE",
          resourceType: "Professional",
          resourceId: record.id,
          result: "SUCCESS",
          requestId: context.requestId,
          metadata: { toStatus: transition.to, specialties: specialtyIds.length, createdSpecialties: created },
          ...auditContextFields(context),
        });
        await deps.slotGenerator.generateForProfessional(trx, record.id, now);
        const updated = await deps.profileRepo.findById(trx, record.id);
        if (!updated) throw new NotFoundError();
        return buildView(deps, trx, updated);
      });
    } catch (error) {
      // Corrida: outra conta ligou o mesmo n.º entre a verificação e a escrita (índice único).
      if (isUniqueViolation(error)) throw new ConflictError({ detail: "Este n.º de Ordem já está ligado a outra conta." });
      throw error;
    }
  };
}
