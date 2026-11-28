import type { Message } from "../application/ports.js";

/** Os dois lados veem o mesmo: nunca quem da equipa escreveu. */
export const messageDto = (m: Message) => ({ id: m.id, seq: m.seq, side: m.side, body: m.body, createdAt: m.createdAt.toISOString() });
