import { createHash } from "node:crypto";
import type { Store } from "express-rate-limit";
import type { PrismaClient } from "./generated/prisma/client.js";

// Each scope has its own fixed window. PostgreSQL serializes concurrent
// upserts from different function instances using the unique bucket key.
export function postgresStore(db: PrismaClient, scope: string): Store {
  let windowMs = 60_000;
  const keyOf = (ip: string) =>
    createHash("sha256")
      .update(scope + "|" + ip)
      .digest("hex");
  return {
    prefix: scope,
    init(options) {
      windowMs = options.windowMs;
    },
    async increment(ip) {
      const key = keyOf(ip);
      const rows = await db.$queryRaw<{ totalHits: number; resetTime: Date }[]>`
        INSERT INTO "RequestWindow" ("key","hits","expiresAt")
        VALUES (${key},1,CURRENT_TIMESTAMP + ${windowMs}::int * interval '1 millisecond')
        ON CONFLICT ("key") DO UPDATE SET
          "hits"=CASE WHEN "RequestWindow"."expiresAt" <= CURRENT_TIMESTAMP THEN 1 ELSE "RequestWindow"."hits"+1 END,
          "expiresAt"=CASE WHEN "RequestWindow"."expiresAt" <= CURRENT_TIMESTAMP THEN EXCLUDED."expiresAt" ELSE "RequestWindow"."expiresAt" END
        RETURNING "hits" AS "totalHits","expiresAt" AS "resetTime"`;
      // Reclaim inactive buckets without a cron job or a raw IP log.
      if (Math.random() < 0.01)
        await db.requestWindow.deleteMany({
          where: { expiresAt: { lt: new Date(Date.now() - 3600_000) } },
        });
      return rows[0]!;
    },
    async decrement(ip) {
      await db.requestWindow.updateMany({
        where: { key: keyOf(ip), hits: { gt: 0 } },
        data: { hits: { decrement: 1 } },
      });
    },
    async resetKey(ip) {
      await db.requestWindow.deleteMany({ where: { key: keyOf(ip) } });
    },
  };
}

export function sharedLimit(db: PrismaClient, scope: string) {
  return process.env.NODE_ENV === "production" || process.env.VERCEL === "1"
    ? { store: postgresStore(db, scope) }
    : {};
}
