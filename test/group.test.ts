import { test } from "node:test";
import assert from "node:assert/strict";
import { evalUser, db, request } from "./helpers.js";
const group = (
  op: string,
  body: object,
  status: number | number[] = 200,
  token?: string,
) => request("/api/group/" + op, status, body, token);
async function start(budget = 1500) {
  const { user, token } = await evalUser("veg");
  await request(
    "/api/profile",
    200,
    { budget, address: "Host private address" },
    token,
    "PATCH",
  );
  const cart = await request(
    "/api/cart/items",
    200,
    { dishId: "D0001" },
    token,
  );
  const { invite } = await group(
    "start",
    { version: cart.version },
    201,
    token,
  );
  return { token, id: user.id, invite, version: cart.version };
}
test("shared menu omits host information and limits guests to safe additions", async () => {
  const { invite, token, version } = await start(500);
  const view = await group("view", { invite });
  assert.equal(view.total, 343);
  assert.equal(view.version, version);
  assert.ok(view.menu.length);
  assert.doesNotMatch(
    JSON.stringify(view),
    /Host private|address|email|groupHash|userId|rules|profile|token|invite|distanceKm/i,
  );
  await group("start", { version }, 401, invite);
  await request("/api/orders/preview", 401, {}, invite);
  await request("/api/cart", 401, undefined, invite);
  await group(
    "add",
    { invite, version, dishId: "D0001", action: "clear" },
    400,
  );
  for (const dishId of ["D0002", "D0010", "D2114", "D0001"]) {
    const rejected = await group("add", { invite, dishId, version }, 422);
    assert.equal(rejected.details, undefined);
  }
  assert.equal((await request("/api/cart", 200, undefined, token)).total, 343);
});
test("guests cannot race an edit or reuse the host's earlier quote", async () => {
  const { token, invite, version } = await start();
  const quote = await request("/api/orders/preview", 200, {}, token);
  const edit = { invite, dishId: "D0001", version };
  const results = await Promise.all([
    group("add", edit, [200, 409]),
    group("add", edit, [200, 409]),
  ]);
  assert.equal(results.filter((r) => r.total === 686).length, 1);
  assert.equal(results.filter((r) => r.code === "STALE_CART").length, 1);
  await request(
    "/api/orders/place",
    409,
    { confirmationId: quote.confirmationId, confirmed: true },
    token,
  );
  const latest = await request("/api/orders/preview", 200, {}, token);
  assert.equal(latest.total, 686);
  await request(
    "/api/orders/place",
    201,
    { confirmationId: latest.confirmationId, confirmed: true },
    token,
  );
  await group("view", { invite }, 410);
});
test("rotation, host revocation, emptying and expiry cut off group access", async () => {
  const { id, token, invite, version } = await start();
  const rotate = () => group("start", { version }, 201, token);
  const second = await rotate();
  await group("view", { invite }, 410);
  await group("end", {}, 200, token);
  await group("view", { invite: second.invite }, 410);
  const expired = await rotate();
  await db.cart.update({
    where: { userId: id },
    data: { groupUntil: new Date(0) },
  });
  await group("add", { invite: expired.invite, version, dishId: "D0001" }, 410);
  const last = await rotate();
  await request("/api/cart", 200, undefined, token, "DELETE");
  await group("view", { invite: last.invite }, 410);
  await group("start", { version: version + 1 }, 409, token);
});
test("a guest's saved exclusions and additional restrictions apply without changing the host's limits", async () => {
  const { invite, version } = await start();
  const guest = await evalUser("veg");
  const dish = await db.dish.findUniqueOrThrow({ where: { id: "D0001" } });
  const exclude = dish.allergens.length
    ? { allergens: dish.allergens }
    : { diet: "jain" };
  const saved = await request(
    "/api/profile",
    200,
    exclude,
    guest.token,
    "PATCH",
  );
  assert.ok(!dish.jainFriendly || saved.allergens.length);
  await group("add", { invite, version, dishId: dish.id }, 422, guest.token);
  await group("add", { invite, version, dishId: dish.id, ...exclude }, 422);
  assert.equal(
    (await group("add", { invite, version, dishId: dish.id })).total,
    686,
  );
});
