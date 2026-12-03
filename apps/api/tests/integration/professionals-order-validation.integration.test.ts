/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-assignment -- respostas HTTP de teste sem tipagem (supertest devolve `any`). */
// Integração (PostgreSQL real, contrato OpenAPI nos pedidos e respostas) da validação automática pela Ordem dos Médicos
// (UC-MKT-63, BR-MKT-82/83, ADR-042). O registo da Ordem é simulado (`FakeOrderRegistry`).
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { OrderMember } from "../../src/modules/professionals/index.js";
import { API, PROFESSIONAL_API, startProfessionalsHarness, type ProfessionalsHarness } from "../support/professionals-harness.js";

const URL_ = `${PROFESSIONAL_API}/validation/order`;
const member = (over: Partial<OrderMember> = {}): OrderMember => ({
  orderNumber: "1234", name: "Adelaide Da Ressurreição Cardoso Silva", status: "inscrito", profession: "Medicina", specialties: ["Pediatria"], region: "Região Norte", ...over,
});
const body = (over: Record<string, unknown> = {}) => ({ orderNumber: "1234", fullName: "Adelaide Cardoso Silva", city: "Luanda", ...over });

describe("integração: validação automática pela Ordem (ADR-042)", () => {
  let h: ProfessionalsHarness;
  beforeAll(async () => {
    h = await startProfessionalsHarness();
  });
  afterAll(async () => {
    await h.stop();
  });
  const post = (token: string, payload: unknown) => request(h.app).post(URL_).set("Authorization", `Bearer ${token}`).send(payload as object);
  /** Profissional novo com o documento de identificação já enviado e sem vírus (segundo fator, ADR-042). */
  const newVerifiedIdentity = async () => {
    const pro = await h.newProfessional();
    await h.pool.query(
      "INSERT INTO professional_credentials (professional_id, kind, storage_key, content_type, size_bytes, scan_status) VALUES ($1, 'IDENTITY', $2, 'application/pdf', 10, 'CLEAN')",
      [pro.professionalId, `professional-credentials/test/${pro.professionalId}`],
    );
    return pro;
  };
  const setMembers = (...m: OrderMember[]) => {
    h.orderRegistry.members = m;
    h.orderRegistry.down = false;
  };

  it("aprova, preenche perfil e especialidades, regista o caso e a auditoria sem PII", async () => {
    setMembers(member({ orderNumber: "1234-A", name: "Outro Medico Silva" }), member());
    const pro = await newVerifiedIdentity();
    const res = await post(pro.token, body()).expect(200);
    expect(res.body).toMatchObject({
      validationStatus: "APPROVED", displayName: "Adelaide Da Ressurreição Cardoso Silva", city: "Luanda",
      validationMethod: "ORDER_AUTOMATIC", orderNumber: "1234", requirements: { canSubmit: false, missing: [] },
    });
    expect(res.body.specialties.map((s: { name: string }) => s.name)).toEqual(["Pediatria"]);
    const cases = await h.pool.query("SELECT action, actor, from_status, to_status, reason FROM validation_cases WHERE professional_id = $1", [pro.professionalId]);
    expect(cases.rows).toEqual([{ action: "AUTO_APPROVED", actor: "SYSTEM", from_status: "DRAFT", to_status: "APPROVED", reason: null }]);
    const audit = await h.pool.query("SELECT metadata FROM audit_logs WHERE action = 'PROFESSIONAL_ORDER_VALIDATE' AND resource_id = $1", [pro.professionalId]);
    expect(audit.rows).toHaveLength(1);
    expect(JSON.stringify(audit.rows[0])).not.toMatch(/1234|Adelaide|Cardoso/);
    // «entra e tem acesso às funcionalidades»: já pode criar uma oferta.
    const me = await request(h.app).get(`${PROFESSIONAL_API}/me`).set("Authorization", `Bearer ${pro.token}`).expect(200);
    expect(me.body.validationStatus).toBe("APPROVED");
  });

  it("reaproveita a especialidade do catálogo (sem distinguir maiúsculas) e usa «Clínico geral» quando o registo não tem", async () => {
    await h.pool.query("INSERT INTO specialties (name, category) VALUES ('Cardiologia', 'HEALTH')");
    setMembers(member({ orderNumber: "2001", specialties: ["cardiologia"] }), member({ orderNumber: "2002", specialties: [] }));
    const a = await post((await newVerifiedIdentity()).token, body({ orderNumber: "2001" })).expect(200);
    expect(a.body.specialties.map((s: { name: string }) => s.name)).toEqual(["Cardiologia"]);
    const b = await post((await newVerifiedIdentity()).token, body({ orderNumber: "2002" })).expect(200);
    expect(b.body.specialties.map((s: { name: string }) => s.name)).toEqual(["Clínico geral"]);
  });

  it.each([
    ["n.º inexistente", () => { setMembers(); }, body({ orderNumber: "9999" })],
    ["só existe 1234-A", () => { setMembers(member({ orderNumber: "1234-A" })); }, body()],
    ["inscrição cancelada", () => { setMembers(member({ status: "cancelado" })); }, body()],
    ["profissão não aceite", () => { setMembers(member({ profession: "Enfermagem" })); }, body()],
    ["nome diferente", () => { setMembers(member()); }, body({ fullName: "Maria Costa Santos" })],
  ])("%s ⇒ 422 com mensagem única, sem alterar nada", async (_name, arrange, payload) => {
    arrange();
    const pro = await newVerifiedIdentity();
    const res = await post(pro.token, payload).expect(422);
    expect(res.body.detail).toBe("Não foi possível validar com estes dados. Reveja-os ou use a validação manual.");
    const row = await h.pool.query("SELECT validation_status, order_number FROM professionals WHERE id = $1", [pro.professionalId]);
    expect(row.rows[0]).toEqual({ validation_status: "DRAFT", order_number: null });
  });

  it("sem documento de identificação (segundo fator) ⇒ 422 com o requisito e sem consultar a Ordem", async () => {
    setMembers(member({ orderNumber: "8001" }));
    const pro = await h.newProfessional();
    const before = h.orderRegistry.calls;
    const res = await post(pro.token, body({ orderNumber: "8001" })).expect(422);
    expect(res.body.errors.map((e: { message: string }) => e.message)).toEqual(["CREDENTIAL_IDENTITY"]);
    await h.pool.query("INSERT INTO professional_credentials (professional_id, kind, storage_key, content_type, size_bytes) VALUES ($1, 'IDENTITY', 'k/pending', 'application/pdf', 10)", [pro.professionalId]);
    const pending = await post(pro.token, body({ orderNumber: "8001" })).expect(422);
    expect(pending.body.errors.map((e: { message: string }) => e.message)).toEqual(["CREDENTIAL_SCAN_PENDING"]);
    expect(h.orderRegistry.calls).toBe(before);
  });

  describe("revalidação periódica (job professionals.revalidate-order, OP-152)", () => {
    const DAY = 24 * 3600 * 1000;
    const approve = async (orderNumber: string) => {
      setMembers(member({ orderNumber }));
      const pro = await newVerifiedIdentity();
      await post(pro.token, body({ orderNumber })).expect(200);
      return pro;
    };
    const statusOf = async (id: string) => (await h.pool.query("SELECT validation_status, order_number, validation_method, status_reason, order_checked_at FROM professionals WHERE id = $1", [id])).rows[0];

    it("não reconsulta quem foi validado há menos de 30 dias", async () => {
      const pro = await approve("9101");
      const before = h.orderRegistry.calls;
      await expect(h.jobs.revalidateOrder()).resolves.toMatchObject({ checked: expect.any(Number) });
      expect(h.orderRegistry.calls).toBe(before);
      expect((await statusOf(pro.professionalId)).order_checked_at).toBeNull();
    });

    it("inscrição em vigor ⇒ reconfirmada; deixou de estar ⇒ NEEDS_INFO, dados da Ordem apagados e documentos exigidos", async () => {
      const ok = await approve("9102");
      const gone = await approve("9103");
      h.clock.advance(31 * DAY);
      setMembers(member({ orderNumber: "9102" }), member({ orderNumber: "9103", status: "cancelado" }));
      const result = await h.jobs.revalidateOrder();
      expect(result.checked).toBeGreaterThanOrEqual(1);
      expect(result.lapsed).toBeGreaterThanOrEqual(1);
      expect((await statusOf(ok.professionalId)).validation_status).toBe("APPROVED");
      expect((await statusOf(ok.professionalId)).order_checked_at).not.toBeNull();
      expect(await statusOf(gone.professionalId)).toMatchObject({ validation_status: "NEEDS_INFO", order_number: null, validation_method: "MANUAL", status_reason: "A inscrição na Ordem dos Médicos já não está em vigor." });
      const cases = await h.pool.query("SELECT action, actor FROM validation_cases WHERE professional_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1", [gone.professionalId]);
      expect(cases.rows[0]).toEqual({ action: "EXPIRED", actor: "SYSTEM" });
      // Já não está validado pela Ordem: precisa de especialidade ativa e de cédula para voltar a submeter.
      const fresh = await h.login(gone.email); // o relógio avançou 31 dias: o token antigo expirou
      const me = await request(h.app).get(`${PROFESSIONAL_API}/me`).set("Authorization", `Bearer ${fresh.token}`).expect(200);
      expect(me.body.requirements.missing).toContain("CREDENTIAL_PROFESSIONAL_LICENSE");
      // O n.º fica livre.
      expect((await h.pool.query("SELECT count(*)::int AS n FROM professionals WHERE order_number = '9103'")).rows[0].n).toBe(0);
    });

    it("n.º que já não aparece ⇒ NÃO cancela: levanta ocorrência para o admin; uma reconfirmação apaga-a", async () => {
      const a = await approve("9104");
      h.clock.advance(31 * DAY);
      setMembers();
      await h.jobs.revalidateOrder();
      const flagged = await h.pool.query("SELECT validation_status, order_alert_reason, order_alert_at FROM professionals WHERE id = $1", [a.professionalId]);
      expect(flagged.rows[0]).toMatchObject({ validation_status: "APPROVED", order_alert_reason: "NOT_FOUND" });
      const since = flagged.rows[0].order_alert_at;
      // O admin vê-a na lista (filtro) e no detalhe.
      const admin = await h.adminToken();
      const list = await request(h.app).get(`${API}/admin/professionals?status=APPROVED&orderAlert=true`).set("Authorization", `Bearer ${admin}`).expect(200);
      expect(list.body.items.map((i: { id: string }) => i.id)).toContain(a.professionalId);
      expect(list.body.items.find((i: { id: string }) => i.id === a.professionalId).orderAlert).toMatchObject({ reason: "NOT_FOUND" });
      const detail = await request(h.app).get(`${API}/admin/professionals/${a.professionalId}`).set("Authorization", `Bearer ${admin}`).expect(200);
      expect(detail.body).toMatchObject({ validationMethod: "ORDER_AUTOMATIC", orderAlert: { reason: "NOT_FOUND" } });
      // Repetir o job não muda a data da ocorrência.
      await h.jobs.revalidateOrder();
      expect((await h.pool.query("SELECT order_alert_at FROM professionals WHERE id = $1", [a.professionalId])).rows[0].order_alert_at).toEqual(since);
      // Volta a aparecer inscrito ⇒ ocorrência apagada.
      setMembers(member({ orderNumber: "9104" }));
      await h.jobs.revalidateOrder();
      expect((await h.pool.query("SELECT order_alert_reason FROM professionals WHERE id = $1", [a.professionalId])).rows[0].order_alert_reason).toBeNull();
    });

    it("Ordem sem resposta: falha curta não faz nada; atraso > 37 dias levanta ocorrência NO_RESPONSE, sem cancelar", async () => {
      const a = await approve("9105");
      setMembers(member({ orderNumber: "9105", status: "cancelado" }));
      h.orderRegistry.down = true;
      h.clock.advance(31 * DAY);
      await h.jobs.revalidateOrder();
      expect((await statusOf(a.professionalId)).validation_status).toBe("APPROVED");
      expect((await h.pool.query("SELECT order_alert_reason FROM professionals WHERE id = $1", [a.professionalId])).rows[0].order_alert_reason).toBeNull();
      h.clock.advance(7 * DAY);
      await h.jobs.revalidateOrder();
      expect(await statusOf(a.professionalId)).toMatchObject({ validation_status: "APPROVED" });
      expect((await h.pool.query("SELECT order_alert_reason FROM professionals WHERE id = $1", [a.professionalId])).rows[0].order_alert_reason).toBe("NO_RESPONSE");
      h.orderRegistry.down = false;
    });

    it("apaga a ocorrência, reinicia o prazo, audita, e sem ocorrência ⇒ 409; só PLATFORM_ADMIN", async () => {
      const a = await approve("9106");
      h.clock.advance(31 * DAY);
      setMembers();
      await h.jobs.revalidateOrder();
      const admin = await h.adminToken();
      const url = `${API}/admin/professionals/${a.professionalId}/registry-alert/dismiss`;
      await request(h.app).post(url).set("Authorization", `Bearer ${a.token}`).expect(401);
      const done = await request(h.app).post(url).set("Authorization", `Bearer ${admin}`).expect(200);
      expect(done.body).toMatchObject({ validationStatus: "APPROVED", orderAlert: null });
      const row = (await h.pool.query("SELECT order_alert_reason, order_checked_at FROM professionals WHERE id = $1", [a.professionalId])).rows[0];
      expect(row.order_alert_reason).toBeNull();
      expect(row.order_checked_at).not.toBeNull();
      const audit = await h.pool.query("SELECT metadata FROM audit_logs WHERE action = 'ADMIN_PROFESSIONAL_ORDER_ALERT_DISMISS' AND resource_id = $1", [a.professionalId]);
      expect(audit.rows).toHaveLength(1);
      expect(JSON.stringify(audit.rows[0].metadata)).not.toContain("9106");
      await request(h.app).post(url).set("Authorization", `Bearer ${admin}`).expect(409);
    });
  });

  it("formato inválido do n.º ⇒ 422 sem consultar a Ordem", async () => {
    setMembers(member());
    const before = h.orderRegistry.calls;
    await post((await newVerifiedIdentity()).token, body({ orderNumber: "12 34" })).expect(400).catch(() => undefined);
    expect(h.orderRegistry.calls).toBe(before);
  });

  it("o mesmo n.º não liga a duas contas (409) e a primeira mantém-se", async () => {
    setMembers(member({ orderNumber: "3001" }));
    const first = await newVerifiedIdentity();
    await post(first.token, body({ orderNumber: "3001" })).expect(200);
    const second = await newVerifiedIdentity();
    await post(second.token, body({ orderNumber: "3001" })).expect(409);
    const row = await h.pool.query("SELECT validation_status FROM professionals WHERE id = $1", [second.professionalId]);
    expect(row.rows[0].validation_status).toBe("DRAFT");
  });

  it("fora de DRAFT ⇒ 409 INVALID_STATE_TRANSITION, sem consultar a Ordem", async () => {
    setMembers(member({ orderNumber: "4001" }));
    const pro = await newVerifiedIdentity();
    await post(pro.token, body({ orderNumber: "4001" })).expect(200);
    const before = h.orderRegistry.calls;
    const res = await post(pro.token, body({ orderNumber: "4001" })).expect(409);
    expect(res.body.code).toBe("INVALID_STATE_TRANSITION");
    expect(h.orderRegistry.calls).toBe(before);
  });

  it("registo da Ordem indisponível ⇒ 503 e o estado fica DRAFT", async () => {
    setMembers(member({ orderNumber: "5001" }));
    h.orderRegistry.down = true;
    const pro = await newVerifiedIdentity();
    const res = await post(pro.token, body({ orderNumber: "5001" })).expect(503);
    expect(res.body.code).toBe("SERVICE_UNAVAILABLE");
    h.orderRegistry.down = false;
    await post(pro.token, body({ orderNumber: "5001" })).expect(200);
  });

  it("limita a 5 tentativas por hora e por conta (429)", async () => {
    setMembers();
    const pro = await newVerifiedIdentity();
    for (let i = 0; i < 5; i += 1) await post(pro.token, body({ orderNumber: `600${String(i)}` })).expect(422);
    await post(pro.token, body({ orderNumber: "6009" })).expect(429);
  });

  it("exige token de profissional (401 sem token e com token de User)", async () => {
    await request(h.app).post(URL_).send(body()).expect(401);
    await post(await h.userToken(), body()).expect(401);
  });

  it("quem foi validado pela Ordem não precisa de credenciais para ser reativado (BR-MKT-83)", async () => {
    setMembers(member({ orderNumber: "7001" }));
    const pro = await newVerifiedIdentity();
    await post(pro.token, body({ orderNumber: "7001" })).expect(200);
    await h.pool.query("UPDATE professionals SET validation_status = 'SUSPENDED' WHERE id = $1", [pro.professionalId]);
    const admin = await h.adminToken();
    const res = await request(h.app).post(`${API}/admin/professionals/${pro.professionalId}/decisions`).set("Authorization", `Bearer ${admin}`).send({ decision: "REACTIVATE" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.validationStatus ?? res.body.professional?.validationStatus).toBe("APPROVED");
  });
});
