import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { createApp } from "../src/app.js";
import { createDb } from "../src/db.js";
import { authenticate } from "../src/auth.js";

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
    await db.user.deleteMany({ where: { id: { in: [...created] } } });
  } finally {
    await db.$disconnect();
  }
});

async function request(
  path: string,
  status: number,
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
  assert.equal(res.status, status, path);
  return status === 204 ? null : res.json();
}
const profile = {
  diet: "veg",
  allergens: ["peanut"],
  city: "Bengaluru",
  budget: 500,
};

test("health and persisted v1 catalogue", async () => {
  assert.equal((await request("/health", 200)).status, "ok");
  const restaurants = await db.restaurant.findMany({
    select: {
      id: true,
      city: true,
      isOpen: true,
      _count: { select: { dishes: true } },
    },
  });
  assert.equal(restaurants.length, 120);
  assert.equal(new Set(restaurants.map((r) => r.city)).size, 6);
  assert.equal(restaurants.filter((r) => !r.isOpen).length, 9);
  assert.ok(restaurants.every((r) => r._count.dishes === 25));
  assert.equal(await db.dish.count(), 3000);
  const dosa = await db.dish.findUniqueOrThrow({ where: { id: "D0001" } });
  assert.equal(dosa.restaurantId, "R001");
  assert.equal(dosa.name, "Mysore Masala Dosa");
  assert.equal(dosa.price, 343);
  assert.ok((await db.dish.count({ where: { spiceLevel: 0 } })) > 0);
});

test("signup, credential checks, session independence and logout", async () => {
  const email = randomUUID() + "@example.com";
  const password = randomUUID();
  const signup = {
    ...profile,
    email: email.toUpperCase(),
    password,
    address: "12 Test Road",
    lat: 12.9,
    lng: 77.6,
  };
  const { user, token } = await request("/api/auth/signup", 201, signup);
  created.add(user.id);
  assert.equal(user.email, email);
  assert.ok(!("passwordHash" in user));
  const account = await db.user.findUniqueOrThrow({
    where: { id: user.id },
    include: { sessions: true, cart: true },
  });
  assert.ok(account.passwordHash);
  assert.ok(account.passwordHash.startsWith("scrypt-v1$"));
  assert.ok(!account.passwordHash.includes(password));
  assert.notEqual(account.sessions[0]?.tokenHash, token);
  assert.equal(account.cart?.userId, user.id);
  await request("/api/auth/signup", 409, { ...signup, email });
  await request("/api/auth/login", 401, { email, password: randomUUID() });
  const login = await request("/api/auth/login", 200, { email, password });
  assert.deepEqual(login.user, user);
  assert.notEqual(login.token, token);
  await request("/api/auth/logout", 204, {}, token);
  await request("/api/profile", 401, undefined, token);
  const updated = await request(
    "/api/profile",
    200,
    {
      address: "New Road",
      budget: 300,
      allergens: ["peanuts", "peanut", "tree nuts"],
    },
    login.token,
    "PATCH",
  );
  assert.equal(updated.budget, 300);
  assert.equal(updated.lat, null);
  assert.equal(updated.lng, null);
  assert.deepEqual(updated.allergens, ["peanut", "tree_nut"]);
  assert.deepEqual(
    await request("/api/profile", 200, undefined, login.token),
    updated,
  );
  const saved = await db.user.findUniqueOrThrow({ where: { id: user.id } });
  assert.equal(saved.profileVersion, 2);
  await db.session.updateMany({
    where: { userId: user.id },
    data: { expiresAt: new Date(0) },
  });
  await request("/api/profile", 401, undefined, login.token);
});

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

test("fresh eval users have independent profiles and carts for all four diets", async () => {
  const a = await evalUser("veg");
  const b = await evalUser("veg");
  assert.notEqual(a.user.id, b.user.id);
  await request(
    "/api/profile",
    400,
    { id: b.user.id, budget: 1 },
    a.token,
    "PATCH",
  );
  await request("/api/profile", 200, { budget: 240 }, a.token, "PATCH");
  assert.equal(
    (await request("/api/profile", 200, undefined, b.token)).budget,
    500,
  );
  const ids = [a.user.id, b.user.id];
  assert.equal(await db.cart.count({ where: { userId: { in: ids } } }), 2);
  for (const diet of ["jain", "eggetarian", "nonveg"]) await evalUser(diet);
});

test("reject missing credentials, invalid profile values and privilege fields", async () => {
  await request("/api/profile", 401);
  await request("/api/profile", 401, undefined, "junk");
  for (const invalid of [
    { diet: "vegan" },
    { budget: -1 },
    { budget: 2.5 },
    { allergens: ["mystery"] },
    { city: "Unknown" },
    { isEval: false },
  ]) {
    await request("/api/eval/token", 400, { ...profile, ...invalid });
  }
  const signup = {
    ...profile,
    email: "test@example.com",
    password: randomUUID(),
  };
  await request("/api/auth/signup", 400, signup);
  await request("/api/auth/signup", 400, { ...signup, address: "A", lat: 20 });
  await request("/api/auth/signup", 400, {
    ...signup,
    address: "A",
    password: "short",
  });
});

test("database rejects cross-restaurant cart items and invalid quantities", async () => {
  const { user } = await evalUser("veg");
  const userId = user.id;
  await db.cart.update({ where: { userId }, data: { restaurantId: "R001" } });
  const item = { userId, restaurantId: "R001", dishId: "D0001", quantity: 1 };
  await db.cartItem.create({ data: item });
  const other = await db.dish.findFirstOrThrow({
    where: { restaurantId: "R002" },
  });
  await assert.rejects(
    db.cartItem.create({ data: { ...item, dishId: other.id } }),
    { code: "P2003" },
  );
  await assert.rejects(
    db.cartItem.create({
      data: { ...item, restaurantId: "R002", dishId: other.id },
    }),
    { code: "P2003" },
  );
  await assert.rejects(
    db.cartItem.update({
      where: { userId_dishId: { userId, dishId: item.dishId } },
      data: { quantity: 0 },
    }),
    /positive_cart_quantity/,
  );
  assert.equal(await db.cartItem.count({ where: { userId } }), 1);
});
