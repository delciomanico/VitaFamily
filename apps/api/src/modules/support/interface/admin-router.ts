// Controllers HTTP da equipa (openapi.yaml, tag Admin: `/admin/support-threads*`, `/admin/announcements*`). `no-store`.
import { Router } from "express";
import { getActor } from "../../../platform/actor/index.js";
import { UnauthenticatedError } from "../../../platform/errors/index.js";
import { asyncHandler, buildRequestContext, requireParam } from "../../../platform/http/index.js";
import type { AdminSupportUseCases, AdminThreadView, AnnouncementInput, AnnouncementView } from "../application/admin-support.js";
import type { AdminActor } from "../application/ports.js";
import { messageDto } from "./dto.js";
import { body, pageQuery, queryNumber, queryString } from "./http-helpers.js";

function requireActor(): AdminActor {
  const actor = getActor();
  if (!actor) throw new UnauthenticatedError({ detail: "Sem sessão válida." });
  return { userId: actor.userId, platformAdmin: actor.platformAdmin, ...(actor.adminRole ? { adminRole: actor.adminRole } : {}) };
}

const threadDto = (t: AdminThreadView) => ({
  id: t.id,
  subject: t.subject,
  status: t.status,
  openedBy: t.openedBy,
  unreadCount: t.unreadCount,
  lastMessageAt: t.lastMessageAt.toISOString(),
  createdAt: t.createdAt.toISOString(),
  user: t.user,
});

const announcementDto = (a: AnnouncementView) => ({
  id: a.id,
  title: a.title,
  body: a.body,
  audience: a.audience,
  push: a.push,
  email: a.email,
  createdAt: a.createdAt.toISOString(),
  recipientCount: a.recipientCount,
  readCount: a.readCount,
  pushSent: a.pushSent,
  pushFailed: a.pushFailed,
  emailSent: a.emailSent,
  emailFailed: a.emailFailed,
});

export function createAdminSupportRouter(useCases: AdminSupportUseCases): Router {
  const router = Router();
  router.use(["/admin/support-threads", "/admin/announcements"], (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  router.get(
    "/admin/support-threads",
    asyncHandler(async (req, res) => {
      const status = queryString(req, "status");
      const unread: unknown = req.query.unread;
      const userId = queryString(req, "userId");
      const page = await useCases.listThreads(requireActor(), {
        ...pageQuery(req),
        ...(status === "OPEN" || status === "CLOSED" ? { status } : {}),
        ...(unread === true || unread === "true" ? { unread: true } : {}),
        ...(userId ? { userId } : {}),
      });
      res.json({ items: page.items.map(threadDto), nextCursor: page.nextCursor });
    }),
  );

  router.post(
    "/admin/support-threads",
    asyncHandler(async (req, res) => {
      const input = body(req) as { userId: string; subject: string; body: string; clientMessageId: string };
      res.status(201).json(threadDto(await useCases.createThread(requireActor(), input, buildRequestContext(req))));
    }),
  );

  router.get(
    "/admin/support-threads/:threadId",
    asyncHandler(async (req, res) => void res.json(threadDto(await useCases.getThread(requireActor(), requireParam(req, "threadId"))))),
  );

  router.get(
    "/admin/support-threads/:threadId/messages",
    asyncHandler(async (req, res) => {
      const before = queryNumber(req, "before");
      const limit = queryNumber(req, "limit");
      const page = await useCases.listMessages(requireActor(), requireParam(req, "threadId"), { ...(before !== undefined ? { before } : {}), ...(limit !== undefined ? { limit } : {}) }, buildRequestContext(req));
      res.json({ items: page.items.map(messageDto), hasMore: page.hasMore });
    }),
  );

  router.post(
    "/admin/support-threads/:threadId/messages",
    asyncHandler(async (req, res) => {
      const input = body(req) as { body: string; clientMessageId: string };
      res.status(201).json(messageDto(await useCases.sendMessage(requireActor(), requireParam(req, "threadId"), input, buildRequestContext(req))));
    }),
  );

  router.post(
    "/admin/support-threads/:threadId/read",
    asyncHandler(async (req, res) => {
      await useCases.markThreadRead(requireActor(), requireParam(req, "threadId"), Number(body(req).seq));
      res.status(204).end();
    }),
  );

  for (const action of ["close", "reopen"] as const) {
    router.post(
      `/admin/support-threads/:threadId/${action}`,
      asyncHandler(async (req, res) => void res.json(threadDto(await useCases[action](requireActor(), requireParam(req, "threadId"), buildRequestContext(req))))),
    );
  }

  router.get(
    "/admin/announcements",
    asyncHandler(async (req, res) => {
      const page = await useCases.listAnnouncements(requireActor(), pageQuery(req));
      res.json({ items: page.items.map(announcementDto), nextCursor: page.nextCursor });
    }),
  );

  router.post(
    "/admin/announcements",
    asyncHandler(async (req, res) => {
      res.status(201).json(announcementDto(await useCases.createAnnouncement(requireActor(), body(req) as unknown as AnnouncementInput, buildRequestContext(req))));
    }),
  );

  return router;
}
