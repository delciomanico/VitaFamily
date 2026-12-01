import { describe, expect, it } from "vitest";
import { isActivePhysician, nameMatches, normalizeOrderNumber, selectExactMember, specialtyNamesOf, type OrderMember } from "./order.js";

const member = (over: Partial<OrderMember> = {}): OrderMember => ({
  orderNumber: "1234", name: "Adelaide Da Ressurreição Do Nascimento Cardoso Da Silva", status: "inscrito", profession: "Medicina", specialties: [], region: "Região Norte", ...over,
});

describe("order", () => {
  it("normaliza e valida o n.º de Ordem", () => {
    expect(normalizeOrderNumber(" 1234-a ")).toBe("1234-A");
    for (const bad of ["", "abc", "12345678", "1234-AB", "12 34", 12]) expect(() => normalizeOrderNumber(bad)).toThrow();
  });
  it("compara nomes sem acentos nem maiúsculas e exige ≥ 2 palavras", () => {
    const official = member().name;
    expect(nameMatches("adelaide ressurreicao silva", official)).toBe(true);
    expect(nameMatches("Adelaide Da Silva", official)).toBe(true);
    expect(nameMatches("Adelaide", official)).toBe(false);
    expect(nameMatches("Adelaide Costa", official)).toBe(false);
    expect(nameMatches("da de", official)).toBe(false);
  });
  it("só aceita a correspondência exata do n.º", () => {
    const items = [member({ orderNumber: "1234-A" }), member({ orderNumber: "1234" }), member({ orderNumber: "1234-E" })];
    expect(selectExactMember(items, "1234")?.orderNumber).toBe("1234");
    expect(selectExactMember(items, "1234-E")?.orderNumber).toBe("1234-E");
    expect(selectExactMember(items.slice(0, 1), "1234")).toBeNull();
  });
  it("só médicos inscritos", () => {
    expect(isActivePhysician(member())).toBe(true);
    expect(isActivePhysician(member({ status: "cancelado" }))).toBe(false);
    expect(isActivePhysician(member({ profession: "Medicina Dentária" }))).toBe(true);
    expect(isActivePhysician(member({ profession: "Enfermagem" }))).toBe(false);
  });
  it("especialidades: omissão, sem repetidos, máximo 5", () => {
    expect(specialtyNamesOf(member())).toEqual(["Clínico geral"]);
    expect(specialtyNamesOf(member({ specialties: ["Pediatria", " pediatria ", "A"] }))).toEqual(["Pediatria"]);
    expect(specialtyNamesOf(member({ specialties: ["a1", "b2", "c3", "d4", "e5", "f6"] }))).toHaveLength(5);
  });
});
