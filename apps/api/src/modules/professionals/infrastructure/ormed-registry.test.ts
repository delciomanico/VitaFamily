import { describe, expect, it } from "vitest";
import { OrmedOrderRegistry } from "./ormed-registry.js";

const json = (body: unknown, status = 200) => () => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

describe("OrmedOrderRegistry", () => {
  it("lê os itens e ignora os incompletos", async () => {
    const registry = new OrmedOrderRegistry("https://x.test/api/", json({ items: [
      { numeroOrdem: "1234", name: "A B C", estado: "inscrito", profissao: "Medicina", especialidades: ["Pediatria"], regiao: "Norte" },
      { numeroOrdem: "9", name: "", estado: "inscrito", profissao: "Medicina" },
      { numeroOrdem: "5", name: "D E F", estado: "inscrito", profissao: "Medicina", especialidade: "Clínico geral", especialidades: [] },
    ] }));
    const found = await registry.findByOrderNumber("1234");
    expect(found).toEqual([
      { orderNumber: "1234", name: "A B C", status: "inscrito", profession: "Medicina", specialties: ["Pediatria"], region: "Norte" },
      { orderNumber: "5", name: "D E F", status: "inscrito", profession: "Medicina", specialties: ["Clínico geral"], region: null },
    ]);
  });
  it("erro HTTP, rede ou forma inesperada ⇒ indisponível", async () => {
    for (const impl of [json({}, 500), json({ nope: 1 }), () => Promise.reject(new Error("rede"))]) {
      await expect(new OrmedOrderRegistry("https://x.test/api", impl as typeof fetch).findByOrderNumber("1")).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    }
  });
});
