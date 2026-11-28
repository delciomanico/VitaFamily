// Controllers HTTP do lado do utilizador (openapi.yaml, tag Support). Texto livre: `no-store` e nunca registado.
import { Router, type Request } from "express";
import { getActor } from "../../../platform/actor/index.js";
import { UnauthenticatedError } from "../../../platform/errors/index.js";
import { asyncHandler, requireParam } from "../../../platform/http/index.js";
import type { Message, ReceivedAnnouncement, UserActor } from "../application/ports.js";
import type { ThreadView, UserSupportUseCases } from "../application/user-support.js";
import { body, pageQuery, queryNumber } from "./http-helpers.js";
import { messageDto } from "./dto.js";

function requireUser(): UserActor {
  const actor = getActor();
  if (!actor) throw new UnauthenticatedError({ detail: "Sem sessão válida." });
  return { userId: actor.userId };
}

const threadDto = (t: ThreadView) => ({
  id: t.id,
  subject: t.subject,
  status: t.status,
  openedBy: t.openedBy,
  unreadCount: t.unreadCount,
  lastMessageAt: t.lastMessageAt.toISOString(),
  createdAt: t.createdAt.toISOString(),
});

const announcementDto = (a: ReceivedAnnouncement) => ({ id: a.id, title: a.title, body: a.body, createdAt: a.createdAt.toISOString(), readAt: a.readAt?.toISOString() ?? null });

const messagesQuery = (req: Request) => {
  const before = queryNumber(req, "before");
  const limit = queryNumber(req, "limit");
  return { ...(before !== undefined ? { before } : {}), ...(limit !== undefined ? { limit } : {}) };
};

export function createUserSupportRouter(useCases: UserSupportUseCases): Router {
  const router = Router();
  router.use(["/users/me/inbox", "/users/me/announcements", "/users/me/support-threads"], (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  router.get("/users/me/inbox", asyncHandler(async (_req, res) => void res.json(await useCases.inbox(requireUser()))));

  router.get(
    "/users/me/announcements",
    asyncHandler(async (req, res) => {
      const page = await useCases.listAnnouncements(requireUser(), pageQuery(req));
      res.json({ items: page.items.map(announcementDto), nextCursor: page.nextCursor });
    }),
  );

  router.post(
    "/users/me/announcements/:announcementId/read",
    asyncHandler(async (req, res) => {
      await useCases.markAnnouncementRead(requireUser(), requireParam(req, "announcementId"));
      res.status(204).end();
    }),
  );

  router.get(
    "/users/me/support-threads",
    asyncHandler(async (req, res) => {
      const page = await useCases.listThreads(requireUser(), pageQuery(req));
      res.json({ items: page.items.map(threadDto), nextCursor: page.nextCursor });
    }),
  );

  router.post(
    "/users/me/support-threads",
    asyncHandler(async (req, res) => {
      const input = body(req) as { subject: string; body: string; clientMessageId: string };
      res.status(201).json(threadDto(await useCases.createThread(requireUser(), input)));
    }),
  );

  router.get(
    "/users/me/support-threads/:threadId",
    asyncHandler(async (req, res) => void res.json(threadDto(await useCases.getThread(requireUser(), requireParam(req, "threadId"))))),
  );

  router.get(
    "/users/me/support-threads/:threadId/messages",
    asyncHandler(async (req, res) => {
      const page = await useCases.listMessages(requireUser(), requireParam(req, "threadId"), messagesQuery(req));
      res.json({ items: page.items.map((m: Message) => messageDto(m)), hasMore: page.hasMore });
    }),
  );

  router.post(
    "/users/me/support-threads/:threadId/messages",
    asyncHandler(async (req, res) => {
      const input = body(req) as { body: string; clientMessageId: string };
      res.status(201).json(messageDto(await useCases.sendMessage(requireUser(), requireParam(req, "threadId"), input)));
    }),
  );

  router.post(
    "/users/me/support-threads/:threadId/read",
    asyncHandler(async (req, res) => {
      await useCases.markThreadRead(requireUser(), requireParam(req, "threadId"), Number(body(req).seq));
      res.status(204).end();
    }),
  );

  return router;
}
