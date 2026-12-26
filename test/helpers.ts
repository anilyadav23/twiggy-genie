import assert from "node:assert/strict";
import { once } from "node:events";
import { after, before } from "node:test";
import { createApp } from "../src/app.js";
import { createDb } from "../src/db.js";
import { authenticate } from "../src/auth.js";

process.env.ENABLE_WEATHER = "false";
const db = createDb();
const server = createApp(db).listen(0, "127.0.0.1");
const created = new Set<string>();
let url: string;
before(async () => {
  if (!server.listening) await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  url = "http://127.0.0.1:" + address.port;
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  try {
    const ids = [...created];
    await db.$transaction([
      db.order.deleteMany({ where: { userId: { in: ids } } }),
      db.user.deleteMany({ where: { id: { in: ids } } }),
    ]);
  } finally {
    await db.$disconnect();
  }
});

async function request(
  path: string,
  status: number | number[],
  body?: unknown,
  token?: string,
  method = body === undefined ? "GET" : "POST",
) {
  const res = await fetch(url + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: "Bearer " + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.ok(
    [status].flat().includes(res.status),
    path + " expected " + status + " received " + res.status,
  );
  return res.status === 204 ? null : res.json();
}
const profile = {
  diet: "veg",
  allergens: ["peanut"],
  city: "Bengaluru",
  budget: 500,
};

async function evalUser(diet: string) {
  const result = await request("/api/eval/token", 200, { ...profile, diet });
  assert.deepEqual(Object.keys(result), ["token"]);
  const session = await authenticate(db, "Bearer " + result.token);
  assert.ok(session);
  created.add(session.userId);
  const user = await request("/api/profile", 200, undefined, result.token);
  assert.equal(user.id, session.userId);
  assert.equal(user.isEval, true);
  assert.equal(user.diet, diet);
  assert.deepEqual(user.allergens, ["peanut"]);
  return { ...result, user };
}

export { db, request, evalUser, profile, created, url };
