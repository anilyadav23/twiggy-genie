import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import type { Conversation } from "./agent.js";

// A short transaction claims a turn. Never hold a database connection open
// during model inference or tool calls. A killed function loses its lease.
const available = (tokenHash: string, now: Date) => ({
  tokenHash,
  expiresAt: { gt: now },
  OR: [{ genieBusyUntil: null }, { genieBusyUntil: { lte: now } }],
});

export async function beginTurn(db: PrismaClient, tokenHash: string) {
  const id = randomUUID();
  const now = new Date();
  const [row] = await db.session.updateManyAndReturn({
    where: available(tokenHash, now),
    data: {
      genieTurn: id,
      genieBusyUntil: new Date(now.getTime() + 5 * 60_000),
    },
    select: { genieState: true, genieUntil: true, expiresAt: true },
  });
  if (!row) return;
  const state: Conversation =
    row.genieUntil && row.genieUntil > now && row.genieState
      ? (row.genieState as Conversation)
      : {};
  return {
    state,
    async finish() {
      const result = await db.session.updateMany({
        where: { tokenHash, genieTurn: id },
        data: {
          genieState: JSON.parse(JSON.stringify(state)),
          genieUntil: new Date(
            Math.min(row.expiresAt.getTime(), Date.now() + 30 * 60_000),
          ),
          genieTurn: null,
          genieBusyUntil: null,
        },
      });
      if (result.count !== 1) throw Error("Chat session expired");
    },
  };
}

export async function resetConversation(db: PrismaClient, tokenHash: string) {
  const result = await db.session.updateMany({
    where: available(tokenHash, new Date()),
    data: {
      genieState: Prisma.DbNull,
      genieUntil: null,
      genieBusyUntil: null,
      genieTurn: null,
    },
  });
  return result.count === 1;
}
