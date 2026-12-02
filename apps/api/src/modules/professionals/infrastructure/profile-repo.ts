// Implementações Kysely/pg das portas `ProfessionalProfileRepository` e `ValidationCaseRepository` (application/ports.ts).
import { sql, type Kysely } from "kysely";
import type { Database } from "../../../platform/db/index.js";
import type {
  CredentialSummary,
  LinkedSpecialty,
  NewValidationCase,
  OrderValidationChange,
  ProfessionalProfileRepository,
  ProfessionalRecord,
  StatusChange,
  ValidationCaseRepository,
  ValidationCaseRow,
} from "../application/ports.js";
import type { ProfilePatch } from "../domain/profile.js";
import "./schema.js";

interface ProfessionalRow {
  id: string;
  account_id: string;
  display_name: string | null;
  bio: string | null;
  city: string | null;
  payment_instructions: string | null;
  validation_status: ProfessionalRecord["validationStatus"];
  status_reason: string | null;
  status_changed_at: Date;
  submitted_at: Date | null;
  approved_at: Date | null;
  validation_method: ProfessionalRecord["validationMethod"];
  order_number: string | null;
  order_region: string | null;
  order_verified_at: Date | null;
  order_checked_at: Date | null;
  order_alert_at: Date | null;
  order_alert_reason: ProfessionalRecord["orderAlertReason"];
  created_at: Date;
}

function toRecord(row: ProfessionalRow): ProfessionalRecord {
  return {
    id: row.id,
    accountId: row.account_id,
    displayName: row.display_name,
    bio: row.bio,
    city: row.city,
    paymentInstructions: row.payment_instructions,
    validationStatus: row.validation_status,
    statusReason: row.status_reason,
    statusChangedAt: row.status_changed_at,
    submittedAt: row.submitted_at,
    approvedAt: row.approved_at,
    validationMethod: row.validation_method,
    orderNumber: row.order_number,
    orderRegion: row.order_region,
    orderVerifiedAt: row.order_verified_at,
    orderCheckedAt: row.order_checked_at,
    orderAlertAt: row.order_alert_at,
    orderAlertReason: row.order_alert_reason,
    createdAt: row.created_at,
  };
}

export class KyselyProfessionalProfileRepository implements ProfessionalProfileRepository<Kysely<Database>> {
  async findById(trx: Kysely<Database>, professionalId: string): Promise<ProfessionalRecord | null> {
    const row = await trx.selectFrom("professionals").selectAll().where("id", "=", professionalId).executeTakeFirst();
    return row ? toRecord(row) : null;
  }

  async findByIdForUpdate(trx: Kysely<Database>, professionalId: string): Promise<ProfessionalRecord | null> {
    const row = await trx.selectFrom("professionals").selectAll().where("id", "=", professionalId).forUpdate().executeTakeFirst();
    return row ? toRecord(row) : null;
  }

  async updateFields(trx: Kysely<Database>, professionalId: string, changes: ProfilePatch, now: Date): Promise<void> {
    await trx
      .updateTable("professionals")
      .set({
        ...(changes.displayName !== undefined ? { display_name: changes.displayName } : {}),
        ...(changes.bio !== undefined ? { bio: changes.bio } : {}),
        ...(changes.city !== undefined ? { city: changes.city } : {}),
        ...(changes.paymentInstructions !== undefined ? { payment_instructions: changes.paymentInstructions } : {}),
        updated_at: now,
      })
      .where("id", "=", professionalId)
      .execute();
  }

  async updateStatus(trx: Kysely<Database>, professionalId: string, change: StatusChange, now: Date): Promise<void> {
    await trx
      .updateTable("professionals")
      .set({
        validation_status: change.validationStatus,
        status_reason: change.statusReason,
        status_changed_at: change.statusChangedAt,
        ...(change.submittedAt !== undefined ? { submitted_at: change.submittedAt } : {}),
        ...(change.approvedAt !== undefined ? { approved_at: change.approvedAt } : {}),
        updated_at: now,
      })
      .where("id", "=", professionalId)
      .execute();
  }

  async setValidationMethodManual(trx: Kysely<Database>, professionalId: string, now: Date): Promise<void> {
    await trx.updateTable("professionals").set({ validation_method: "MANUAL", updated_at: now }).where("id", "=", professionalId).where("validation_method", "is", null).execute();
  }

  async applyOrderValidation(trx: Kysely<Database>, professionalId: string, change: OrderValidationChange, now: Date): Promise<void> {
    await trx
      .updateTable("professionals")
      .set({
        display_name: change.displayName,
        city: change.city,
        validation_method: "ORDER_AUTOMATIC",
        order_number: change.orderNumber,
        order_region: change.orderRegion,
        order_verified_at: change.verifiedAt,
        updated_at: now,
      })
      .where("id", "=", professionalId)
      .execute();
  }

  async setOrderAlert(trx: Kysely<Database>, professionalId: string, reason: ProfessionalRecord["orderAlertReason"], now: Date): Promise<void> {
    await trx
      .updateTable("professionals")
      .set({ order_alert_reason: reason, order_alert_at: reason === null ? null : sql`coalesce(CASE WHEN order_alert_reason = ${reason} THEN order_alert_at END, ${now})`, updated_at: now })
      .where("id", "=", professionalId)
      .execute();
  }

  async markOrderChecked(trx: Kysely<Database>, professionalId: string, now: Date): Promise<void> {
    await trx.updateTable("professionals").set({ order_checked_at: now, order_alert_at: null, order_alert_reason: null, updated_at: now }).where("id", "=", professionalId).execute();
  }

  async clearOrderValidation(trx: Kysely<Database>, professionalId: string, now: Date): Promise<void> {
    await trx
      .updateTable("professionals")
      .set({ validation_method: "MANUAL", order_number: null, order_region: null, order_verified_at: null, order_checked_at: null, order_alert_at: null, order_alert_reason: null, updated_at: now })
      .where("id", "=", professionalId)
      .execute();
  }

  async orderNumberTaken(trx: Kysely<Database>, orderNumber: string): Promise<boolean> {
    const row = await trx.selectFrom("professionals").select("id").where(sql<boolean>`lower(order_number) = lower(${orderNumber})`).limit(1).executeTakeFirst();
    return row !== undefined;
  }

  async listSpecialties(trx: Kysely<Database>, professionalId: string): Promise<LinkedSpecialty[]> {
    return trx
      .selectFrom("professional_specialties as ps")
      .innerJoin("specialties as s", "s.id", "ps.specialty_id")
      .select(["s.id", "s.name", "s.category", "s.active"])
      .where("ps.professional_id", "=", professionalId)
      .orderBy("s.name")
      .execute();
  }

  async lockSpecialtiesByIds(trx: Kysely<Database>, ids: string[]): Promise<LinkedSpecialty[]> {
    if (ids.length === 0) return [];
    return trx.selectFrom("specialties").select(["id", "name", "category", "active"]).where("id", "in", ids).forShare().execute();
  }

  async replaceSpecialties(trx: Kysely<Database>, professionalId: string, specialtyIds: string[]): Promise<void> {
    await trx.deleteFrom("professional_specialties").where("professional_id", "=", professionalId).where("specialty_id", "not in", specialtyIds).execute();
    await trx
      .insertInto("professional_specialties")
      .values(specialtyIds.map((specialty_id) => ({ professional_id: professionalId, specialty_id })))
      .onConflict((oc) => oc.columns(["professional_id", "specialty_id"]).doNothing())
      .execute();
  }

  async hasOffersForSpecialties(trx: Kysely<Database>, professionalId: string, specialtyIds: string[]): Promise<boolean> {
    if (specialtyIds.length === 0) return false;
    const result = await sql<{ found: number }>`
      SELECT 1 AS found FROM professional_offers WHERE professional_id = ${professionalId} AND specialty_id IN (${sql.join(specialtyIds)}) LIMIT 1`.execute(trx);
    return result.rows.length > 0;
  }

  async listIdsByStatus(trx: Kysely<Database>, status: ProfessionalRecord["validationStatus"]): Promise<string[]> {
    const rows = await trx.selectFrom("professionals").select("id").where("validation_status", "=", status).orderBy("id").execute();
    return rows.map((r) => r.id);
  }

  async listCredentialSummaries(trx: Kysely<Database>, professionalId: string): Promise<CredentialSummary[]> {
    const rows = await trx.selectFrom("professional_credentials").select(["kind", "scan_status", "valid_until"]).where("professional_id", "=", professionalId).execute();
    return rows.map((r) => ({ kind: r.kind, scanStatus: r.scan_status, validUntil: r.valid_until }));
  }
}

export class KyselyValidationCaseRepository implements ValidationCaseRepository<Kysely<Database>> {
  async listByProfessional(trx: Kysely<Database>, professionalId: string): Promise<ValidationCaseRow[]> {
    const rows = await trx.selectFrom("validation_cases").selectAll().where("professional_id", "=", professionalId).orderBy("created_at", "desc").orderBy("id", "desc").execute();
    return rows.map((r) => ({ id: r.id, action: r.action, fromStatus: r.from_status, toStatus: r.to_status, actor: r.actor, reason: r.reason, createdAt: r.created_at }));
  }

  async insert(trx: Kysely<Database>, record: NewValidationCase): Promise<void> {
    await trx
      .insertInto("validation_cases")
      .values({
        id: record.id,
        professional_id: record.professionalId,
        action: record.action,
        from_status: record.fromStatus,
        to_status: record.toStatus,
        actor: record.actor,
        decided_by: record.decidedBy ?? null,
        reason: record.reason,
        created_at: record.createdAt,
      })
      .execute();
  }
}
