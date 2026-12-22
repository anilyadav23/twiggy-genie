import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import type { PrismaClient } from "./generated/prisma/client.js";

const params = { N: 2 ** 17, r: 8, p: 1, maxmem: 192 * 1024 * 1024 };
const scheme = "scrypt-v1";
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, params, (error, result) =>
      error ? reject(error) : resolve(result),
    );
  });
}
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const key = await derive(password, salt);
  return [scheme, salt, key.toString("hex")].join("$");
}

export async function checkPassword(
  password: string,
  encoded: string | undefined,
) {
  // Do the same work for an unknown address and a wrong password.
  const [version, salt, hex] = encoded?.split("$") ?? [];
  const key = await derive(password, salt ?? "0".repeat(32));
  const expected = Buffer.from(hex ?? "0".repeat(128), "hex");
  return (
    expected.length === key.length &&
    timingSafeEqual(key, expected) &&
    version === scheme
  );
}

function digest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function newSession(isEval = false) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + (isEval ? 2 : 24) * 60 * 60 * 1000);
  return { token, record: { tokenHash: digest(token), expiresAt } };
}

// Shared by HTTP today and the future MCP transport. A caller never supplies a user ID.
export async function authenticate(
  db: PrismaClient,
  header: string | undefined,
) {
  const token = /^Bearer ([\w-]{43})$/i.exec(header ?? "")?.[1];
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: digest(token) },
    select: { userId: true, tokenHash: true, expiresAt: true },
  });
  return session && session.expiresAt.getTime() > Date.now() ? session : null;
}
