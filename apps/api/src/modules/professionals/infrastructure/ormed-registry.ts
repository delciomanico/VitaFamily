// Adaptador da porta `OrderRegistry` sobre a consulta pública da Ordem dos Médicos de Angola (ADR-042). Endpoint NÃO documentado
// (`GET /members/public-search?q=`): a forma da resposta é validada aqui; qualquer desvio ⇒ indisponível (nunca se aprova às cegas).
import { ServiceUnavailableError } from "../../../platform/errors/index.js";
import type { OrderRegistry } from "../application/ports.js";
import type { OrderMember } from "../domain/order.js";

const TIMEOUT_MS = 8_000;

interface RawItem {
  numeroOrdem?: unknown;
  name?: unknown;
  estado?: unknown;
  profissao?: unknown;
  especialidades?: unknown;
  especialidade?: unknown;
  regiao?: unknown;
}

const str = (value: unknown): string | null => (typeof value === "string" && value.trim().length > 0 ? value.trim() : null);

export class OrmedOrderRegistry implements OrderRegistry {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async findByOrderNumber(orderNumber: string): Promise<OrderMember[]> {
    const url = `${this.baseUrl.replace(/\/+$/, "")}/members/public-search?${new URLSearchParams({ q: orderNumber, page: "1" }).toString()}`;
    let body: unknown;
    try {
      const response = await this.fetchImpl(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
      if (!response.ok) throw new Error(`status ${String(response.status)}`);
      body = await response.json();
    } catch (cause) {
      throw new ServiceUnavailableError({ detail: "O registo da Ordem não está disponível agora.", cause });
    }
    const items = (body as { items?: unknown } | null)?.items;
    if (!Array.isArray(items)) {
      throw new ServiceUnavailableError({ detail: "O registo da Ordem não está disponível agora." });
    }
    return (items as RawItem[]).flatMap((item) => {
      const orderNo = str(item.numeroOrdem);
      const name = str(item.name);
      const status = str(item.estado);
      const profession = str(item.profissao);
      if (!orderNo || !name || !status || !profession) return [];
      const list = Array.isArray(item.especialidades) ? item.especialidades.flatMap((e) => str(e) ?? []) : [];
      const single = str(item.especialidade);
      return [{ orderNumber: orderNo, name, status, profession, specialties: list.length > 0 ? list : single ? [single] : [], region: str(item.regiao) }];
    });
  }
}
