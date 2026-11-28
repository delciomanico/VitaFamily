// Controllers HTTP dos backups (openapi.yaml: adminGetBackups, adminRequestBackup, adminPutBackupSchedule).
import { Router } from "express";
import { getActor } from "../../../platform/actor/index.js";
import { UnauthenticatedError } from "../../../platform/errors/index.js";
import { asyncHandler, buildRequestContext } from "../../../platform/http/index.js";
import type { ActorIdentity, BackupRun, BackupsUseCases } from "../application/backups.js";
import type { BackupSchedule } from "../domain/backup.js";

function requireActor(): ActorIdentity {
  const actor = getActor();
  if (!actor) throw new UnauthenticatedError({ detail: "Sem sessão válida." });
  return { userId: actor.userId, platformAdmin: actor.platformAdmin, ...(actor.adminRole ? { adminRole: actor.adminRole } : {}) };
}

const iso = (date: Date | null): string | null => date?.toISOString() ?? null;

const runDto = (r: BackupRun) => ({
  id: r.id,
  trigger: r.trigger,
  status: r.status,
  requestedAt: r.requestedAt.toISOString(),
  startedAt: iso(r.startedAt),
  finishedAt: iso(r.finishedAt),
  fileName: r.fileName,
  sizeBytes: r.sizeBytes,
  sha256: r.sha256,
  errorCode: r.errorCode,
  fileRemovedAt: iso(r.fileRemovedAt),
});

export function createBackupsRouter(useCases: BackupsUseCases): Router {
  const router = Router();

  router.get(
    "/admin/backups",
    asyncHandler(async (_req, res) => {
      const o = await useCases.overview(requireActor());
      res.set("Cache-Control", "no-store").json({
        schedule: o.schedule,
        agent: { online: o.agent.online, configured: o.agent.configured, lastSeenAt: iso(o.agent.lastSeenAt) },
        lastSuccessAt: iso(o.lastSuccessAt),
        overdue: o.overdue,
        runs: o.runs.map(runDto),
      });
    }),
  );

  router.post(
    "/admin/backups/runs",
    asyncHandler(async (req, res) => {
      res.status(202).json(runDto(await useCases.requestRun(requireActor(), buildRequestContext(req))));
    }),
  );

  router.put(
    "/admin/backups/schedule",
    asyncHandler(async (req, res) => {
      res.json(await useCases.putSchedule(requireActor(), req.body as BackupSchedule, buildRequestContext(req)));
    }),
  );

  return router;
}
