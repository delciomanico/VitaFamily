import { describe, expect, it, vi } from "vitest";
import { loggedJob } from "./job.js";

describe("loggedJob", () => {
  const logger = () => ({ info: vi.fn(), error: vi.fn() });

  it("regista o resultado só quando houve atividade", async () => {
    const log = logger();
    const results = [{ sent: 0 }, { sent: 2 }];
    const job = loggedJob("envio", () => Promise.resolve(results.shift() ?? { sent: 0 }), (r) => r.sent > 0, log);
    await job();
    expect(log.info).not.toHaveBeenCalled();
    await job();
    expect(log.info).toHaveBeenCalledWith({ sent: 2 }, "envio_done");
  });

  it("regista a falha e volta a lançá-la (o pg-boss continua a vê-la)", async () => {
    const log = logger();
    const failure = new Error("base de dados em baixo");
    await expect(loggedJob("envio", () => Promise.reject(failure), () => true, log)()).rejects.toBe(failure);
    expect(log.error).toHaveBeenCalledWith({ err: failure }, "envio_failed");
  });
});
