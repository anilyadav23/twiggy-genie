import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";

export function createDb() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString)
    throw Error(
      "Missing DATABASE_URL. Run npm run db:start or configure .env.",
    );
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString,
      connectionTimeoutMillis: 10000,
      ...(process.env.VERCEL === "1"
        ? { max: 3, idleTimeoutMillis: 5000 }
        : {}),
    }),
  });
}
