import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { db, request, evalUser } from "./helpers.js";
import { advanceOrders, statusAt } from "../src/commerce/orders.js";

async function customer(quantity = 1) {
  const { user, token } = await evalUser("veg");
  const post = (
    path: string,
    body: object = {},
    status: number | number[] = 200,
  ) => request("/api/" + path, status, body, token);
  if (quantity > 1)
    await request("/api/profile", 200, { budget: 5000 }, token, "PATCH");
  if (quantity) await post("cart/items", { dishId: "D0001", quantity });
  return {
    userId: user.id,
    token,
    post,
    preview: (status = 200) => post("orders/preview", {}, status),
    place: (
      confirmationId: string,
      status: number | number[] = 201,
      extra: object = {},
    ) =>
      post(
        "orders/place",
        { confirmationId, confirmed: true, ...extra },
        status,
      ),
    track: (id: string, status = 200) =>
      request("/api/orders/" + id, status, undefined, token),
    cancel: (id: string, status = 200) =>
      post("orders/" + id + "/cancel", {}, status),
    cart: () => request("/api/cart", 200, undefined, token),
  };
}

test("requires authenticated explicit approval and a real, unexpired preview", async () => {
  const a = await customer(0);
  await request("/api/orders/preview", 401, {});
  assert.equal((await a.preview(409)).code, "EMPTY_CART");
  await a.post("cart/items", { dishId: "D0001" });
  const quote = await a.preview();
  assert.equal(quote.total, 343);
  assert.equal(quote.delivery.city, "Bengaluru");
  assert.ok(Date.parse(quote.expiresAt) > Date.now());
  await a.post("orders/place", { confirmed: true }, 400);
  await a.post("orders/place", { confirmationId: quote.confirmationId }, 400);
  await a.place(quote.confirmationId, 400, { confirmed: false });
  await a.place(quote.confirmationId, 400, { total: 1 });
  await a.place(randomUUID(), 404);
  await db.confirmation.update({
    where: { id: quote.confirmationId },
    data: {
      createdAt: new Date(Date.now() - 360000),
      expiresAt: new Date(Date.now() - 60000),
    },
  });
  assert.equal(
    (await a.place(quote.confirmationId, 410)).code,
    "EXPIRED_CONFIRMATION",
  );
  assert.equal((await a.cart()).total, 343);
  assert.equal(await db.order.count({ where: { userId: a.userId } }), 0);
});

test("cart and profile edits invalidate old quotes even at the same total", async () => {
  const a = await customer();
  const q = await a.preview();
  await request(
    "/api/cart/items/D0001",
    200,
    { replacementDishId: "D0003" },
    a.token,
    "PATCH",
  );
  assert.equal(
    (await a.place(q.confirmationId, 409)).code,
    "STALE_CONFIRMATION",
  );
  const q2 = await a.preview();
  await request(
    "/api/profile",
    200,
    { address: "Changed delivery location" },
    a.token,
    "PATCH",
  );
  assert.equal(
    (await a.place(q2.confirmationId, 409)).code,
    "STALE_CONFIRMATION",
  );
  const q3 = await a.preview();
  await request(
    "/api/profile",
    200,
    { allergens: ["gluten"] },
    a.token,
    "PATCH",
  );
  assert.equal(
    (await a.place(q3.confirmationId, 422)).code,
    "ALLERGEN_CONFLICT",
  );
  await a.preview(422);
  assert.equal((await a.cart()).total, 343);
});

test("simultaneous approvals create one snapshot and clear only the owner cart", async () => {
  const a = await customer();
  const b = await customer();
  const q = await a.preview();
  await b.place(q.confirmationId, 404);
  const responses = await Promise.all([
    a.place(q.confirmationId, [201, 409]),
    a.place(q.confirmationId, [201, 409]),
  ]);
  const success = responses.filter((x) => x.orderId);
  assert.equal(success.length, 1);
  assert.ok(responses.some((x) => x.code === "USED_CONFIRMATION"));
  const [order] = success;
  assert.equal(order.status, "PLACED");
  assert.equal(order.items[0].unitPrice, 343);
  assert.equal(order.total, q.total);
  assert.equal(order.etaMinutes, q.etaMinutes);
  assert.ok(!("confirmationId" in order));
  assert.equal(await db.order.count({ where: { userId: a.userId } }), 1);
  assert.equal((await a.cart()).version, q.version + 1);
  assert.equal((await a.cart()).total, 0);
  assert.equal((await b.cart()).total, 343);
  await b.track(order.orderId, 404);
  await b.cancel(order.orderId, 404);
  await a.post("cart/items", { dishId: "D0005" });
  await a.place(q.confirmationId, 409);
  assert.equal((await a.track(order.orderId)).items[0].dishId, "D0001");
  assert.equal((await a.cart()).total, 286);
});

test("large orders require a separate challenge tied to the original quote", async () => {
  const a = await customer(6);
  const quote = await a.preview();
  assert.equal(quote.total, 2058);
  assert.equal(quote.requiresExtraConfirmation, true);
  const id = quote.confirmationId;
  await a.place(id, 409, { challengeId: randomUUID() });
  const first = await a.place(id, 202);
  assert.equal(first.status, "EXTRA_CONFIRMATION_REQUIRED");
  assert.equal((await a.place(id, 202)).challengeId, first.challengeId);
  const another = await a.preview();
  await a.place(another.confirmationId, 409, {
    challengeId: first.challengeId,
  });
  assert.equal((await a.cart()).total, 2058);
  assert.equal(await db.order.count({ where: { userId: a.userId } }), 0);
  const order = await a.place(id, 201, { challengeId: first.challengeId });
  assert.equal(order.total, 2058);
  assert.equal(order.items[0].quantity, 6);
  const saved = await db.confirmation.findUniqueOrThrow({ where: { id } });
  assert.ok(saved.extraApprovedAt && saved.consumedAt);
  await a.place(id, 409, { challengeId: first.challengeId });
});

test("simulator catches up after downtime and closes cancellation at preparation", async () => {
  const a = await customer();
  const order = await a.place((await a.preview()).confirmationId);
  const where = { id: order.orderId };
  for (const [fraction, status] of [
    [0.15, "ACCEPTED"],
    [0.4, "PREPARING"],
    [0.8, "OUT_FOR_DELIVERY"],
    [1.1, "DELIVERED"],
  ] as const) {
    await db.order.update({
      where,
      data: {
        createdAt: new Date(Date.now() - fraction * order.etaMinutes * 2000),
      },
    });
    await advanceOrders(db);
    assert.equal((await db.order.findUniqueOrThrow({ where })).status, status);
    const current = await a.track(order.orderId);
    assert.equal(current.status, status);
    if (fraction >= 0.25)
      assert.equal(
        (await a.cancel(order.orderId, 409)).code,
        "CANCELLATION_CLOSED",
      );
  }
  assert.equal((await a.track(order.orderId)).remainingMinutes, 0);
  assert.equal(
    statusAt(
      { status: "DELIVERED", createdAt: new Date(), etaMinutes: 20 },
      new Date(),
    ),
    "DELIVERED",
  );
});

test("cancellation is idempotent and terminal even when the simulator catches up", async () => {
  const a = await customer();
  const { orderId } = await a.place((await a.preview()).confirmationId);
  assert.equal((await a.cancel(orderId)).status, "CANCELLED");
  await db.order.update({
    where: { id: orderId },
    data: { createdAt: new Date(0) },
  });
  await advanceOrders(db);
  assert.equal((await a.cancel(orderId)).status, "CANCELLED");
  const current = await a.track(orderId);
  assert.equal(current.status, "CANCELLED");
  assert.equal(current.remainingMinutes, 0);
});

test("checkout rechecks live catalogue fields, closure and the exact INR 2000 boundary", async () => {
  const a = await customer(0);
  const restaurant = await db.restaurant.create({
    data: {
      id: "R999",
      name: "Checkout test",
      cuisine: "Test",
      city: "Bengaluru",
      lat: 12.96801,
      lng: 77.5871,
      description: "",
      rating: 4,
      openHours: "10:00-23:00",
      isOpen: true,
      priceBand: 1,
      dishes: {
        create: {
          id: "D9999",
          name: "Test dish",
          price: 1000,
          rating: 4,
          vegType: "veg",
          jainFriendly: true,
          allergens: [],
          spiceLevel: 1,
          prepMinutes: 10,
        },
      },
    },
  });
  try {
    await request("/api/profile", 200, { budget: 3000 }, a.token, "PATCH");
    await a.post("cart/items", { dishId: "D9999", quantity: 2 });
    const q = await a.preview();
    assert.equal(q.requiresExtraConfirmation, false);
    const where = { id: restaurant.id };
    await db.restaurant.update({ where, data: { isOpen: false } });
    assert.equal(
      (await a.place(q.confirmationId, 422)).code,
      "RESTAURANT_CLOSED",
    );
    assert.equal((await a.preview(422)).code, "RESTAURANT_CLOSED");
    await db.restaurant.update({ where, data: { isOpen: true } });
    await db.dish.update({ where: { id: "D9999" }, data: { prepMinutes: 20 } });
    assert.equal(
      (await a.place(q.confirmationId, 409)).code,
      "STALE_CONFIRMATION",
    );
    const newQuote = await a.preview();
    await db.dish.update({ where: { id: "D9999" }, data: { price: 900 } });
    assert.equal(
      (await a.place(newQuote.confirmationId, 409)).code,
      "STALE_CONFIRMATION",
    );
    await db.dish.update({ where: { id: "D9999" }, data: { price: 1000 } });
    const order = await a.place((await a.preview()).confirmationId);
    assert.equal(order.total, 2000);
    await db.dish.update({
      where: { id: "D9999" },
      data: { price: 750, name: "Renamed" },
    });
    const receipt = await a.track(order.orderId);
    assert.equal(receipt.items[0].name, "Test dish");
    assert.equal(receipt.items[0].unitPrice, 1000);
  } finally {
    await db.$transaction([
      db.order.deleteMany({ where: { userId: a.userId } }),
      db.user.delete({ where: { id: a.userId } }),
      db.dish.delete({ where: { id: "D9999" } }),
      db.restaurant.delete({ where: { id: restaurant.id } }),
    ]);
  }
});
