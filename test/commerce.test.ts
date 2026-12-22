import assert from "node:assert/strict";
import { test } from "node:test";
import { evalUser, request } from "./helpers.js";
import { delivery } from "../src/commerce/rules.js";

const items = "/api/cart/items";
async function client(diet = "veg") {
  const { token } = await evalUser(diet);
  return {
    get: (path: string, status = 200) =>
      request("/api/" + path, status, undefined, token),
    profile: (body: unknown) =>
      request("/api/profile", 200, body, token, "PATCH"),
    add: (dishId: string, more: object = {}, status = 200) =>
      request(items, status, { dishId, ...more }, token),
    patch: (dishId: string, body: object, status = 200) =>
      request(items + "/" + dishId, status, body, token, "PATCH"),
    remove: (id?: string, status = 200) =>
      request(
        id ? items + "/" + id : "/api/cart",
        status,
        undefined,
        token,
        "DELETE",
      ),
  };
}

test("distance uses the great-circle formula, including zero distance", () => {
  const place = { city: "Delhi" as const, lat: 0, lng: 0 };
  assert.deepEqual(delivery(place, { lat: 0, lng: 1 }), {
    distanceKm: 111.19,
    travelMinutes: 334,
    locationSource: "profile",
  });
  assert.equal(delivery(place, place).travelMinutes, 0);
});

test("brief example matches the same dish across search, menu and cart", async () => {
  const c = await client();
  const query =
    "?q=dosa&cuisine=south%20indian&veg=true&minSpice=4&maxPrice=299&maxEtaMinutes=30&sort=eta";
  const { restaurants } = await c.get("restaurants" + query);
  assert.deepEqual(
    restaurants.map((r: { id: string }) => r.id),
    ["R085"],
  );
  const [r] = restaurants;
  assert.equal(r.locationSource, "city_centroid");
  const menu = await c.get("restaurants/R085/menu" + query);
  assert.deepEqual(menu.dishes[0], r.topDish);
  const dish = r.topDish;
  assert.equal(dish.id, "D2114");
  assert.equal(dish.price, 272);
  assert.equal(dish.etaMinutes, 19);
  assert.ok(!dish.allergens.includes("peanut"));
  const cart = await c.add(dish.id, {
    constraints: { maxTotal: 300, maxEtaMinutes: 30 },
  });
  assert.equal(cart.etaMinutes, dish.etaMinutes);
  assert.equal(
    (
      await c.patch(
        dish.id,
        { quantity: 2, constraints: { maxTotal: 900 } },
        422,
      )
    ).code,
    "BUDGET_EXCEEDED",
  );
  assert.deepEqual(await c.get("cart"), cart);
});

test("saved coordinates, restaurant and dish ratings, price, spice and ETA filters intersect", async () => {
  const c = await client();
  await c.profile({ lat: 13.04221, lng: 77.61355 });
  const q =
    "?minRating=4.7&minDishRating=4.1&minPrice=343&maxPrice=343&minSpice=4&maxSpice=4&maxEtaMinutes=10";
  const { restaurant, dishes } = await c.get("restaurants/R001/menu" + q);
  assert.equal(restaurant.travelMinutes, 0);
  assert.equal(restaurant.locationSource, "profile");
  assert.ok(dishes.some((d: { id: string }) => d.id === "D0001"));
  for (const d of dishes) {
    assert.equal(d.spiceLevel, 4);
    assert.equal(d.price, 343);
    assert.ok(d.rating >= 4.1);
    assert.equal(d.etaMinutes, d.prepMinutes);
  }
  assert.equal(
    (await c.get("restaurants/R001/menu?maxEtaMinutes=9")).dishes.length,
    0,
  );
  assert.equal(
    (await c.get("restaurants/R001/menu?minRating=4.8")).dishes.length,
    0,
  );
  assert.equal(
    (await c.add("D0001", { constraints: { maxEtaMinutes: 9 } }, 422)).code,
    "ETA_EXCEEDED",
  );
});

test("city, open status and untrusted restaurant text cannot be bypassed", async () => {
  const c = await client();
  const result = await c.get("restaurants");
  assert.ok(result.restaurants.length > 1);
  for (const r of result.restaurants) {
    assert.equal(r.city, "Bengaluru");
    assert.equal(r.isOpen, true);
    assert.ok(!("description" in r));
  }
  const menu = await c.get("restaurants/R007/menu");
  assert.ok(!("description" in menu.restaurant));
  assert.equal(
    (await c.get("restaurants/R013/menu", 409)).code,
    "RESTAURANT_CLOSED",
  );
  await c.get("restaurants/R002/menu", 404);
  assert.equal((await c.add("D0301", {}, 422)).code, "RESTAURANT_CLOSED");
  assert.equal((await c.add("D0026", {}, 422)).code, "OUTSIDE_CITY");
  assert.equal((await c.add("D9999", {}, 404)).code, "DISH_NOT_FOUND");
  assert.equal((await c.get("cart")).items.length, 0);
});

test("profile diet and allergens outrank broader filters and direct cart requests", async () => {
  const c = await client();
  const { dishes } = await c.get(
    "restaurants/R001/menu?diet=nonveg&veg=false&excludeAllergens=tree%20nuts",
  );
  assert.ok(dishes.length);
  for (const d of dishes) {
    assert.equal(d.vegType, "veg");
    assert.ok(
      !d.allergens.includes("peanut") && !d.allergens.includes("tree_nut"),
    );
  }
  assert.equal(
    (await c.add("D0010", { constraints: { allergens: [] } }, 422)).code,
    "ALLERGEN_CONFLICT",
  );
  assert.equal(
    (await c.add("D0002", { constraints: { diet: "nonveg" } }, 422)).code,
    "DIET_CONFLICT",
  );
  const jain = await client("jain");
  assert.equal((await jain.add("D0001", {}, 422)).code, "DIET_CONFLICT");
  await jain.add("D0009");
  const egg = await client("eggetarian");
  await egg.add("D0159");
  await egg.remove();
  assert.equal((await egg.add("D0002", {}, 422)).code, "DIET_CONFLICT");
  const meat = await client("nonveg");
  await meat.profile({ allergens: ["egg"] });
  assert.equal((await meat.add("D0464", {}, 422)).code, "ALLERGEN_CONFLICT");
  await meat.add("D0002");
});

test("one-order exclusions persist, swaps are atomic and clearing resets the cart", async () => {
  const c = await client("nonveg");
  await c.profile({ budget: 1500 });
  const first = await c.add("D0001", {
    quantity: 2,
    constraints: { diet: "veg", allergens: ["tree nuts"] },
  });
  assert.equal(first.total, 686);
  assert.equal(
    (await c.patch("D0001", { replacementDishId: "D0009" }, 422)).code,
    "ALLERGEN_CONFLICT",
  );
  assert.equal((await c.add("D0002", {}, 422)).code, "DIET_CONFLICT");
  assert.equal((await c.add("D0151", {}, 409)).code, "RESTAURANT_MISMATCH");
  assert.deepEqual(await c.get("cart"), first);
  const swapped = await c.patch("D0001", {
    replacementDishId: "D0005",
    expectedVersion: first.version,
  });
  assert.equal(swapped.total, 572);
  assert.equal(swapped.items[0].quantity, 2);
  assert.equal(swapped.items[0].dish.id, "D0005");
  const both = await c.add("D0001");
  assert.equal(both.etaMinutes, both.restaurant.travelMinutes + 30);
  assert.equal(both.total, 915);
  const reduced = await c.remove("D0005");
  assert.equal(reduced.items.length, 1);
  assert.equal(reduced.etaMinutes, reduced.restaurant.travelMinutes + 10);
  const empty = await c.remove();
  assert.equal(empty.restaurant, null);
  assert.equal(empty.rules.diet, "nonveg");
  assert.deepEqual(empty.rules.allergens, ["peanut"]);
  await c.add("D0151");
});

test("profile changes invalidate incompatible carts and still allow deletion", async () => {
  const c = await client("nonveg");
  await c.profile({ budget: 5000 });
  const cart = await c.add("D0002", { quantity: 8 });
  assert.equal(cart.requiresExtraConfirmation, true);
  await c.profile({ diet: "veg" });
  assert.equal((await c.get("cart")).valid, false);
  assert.equal((await c.add("D0001", {}, 422)).code, "DIET_CONFLICT");
  assert.equal((await c.remove("D0002")).total, 0);
});

test("concurrent requests serialize, enforce total budget and isolate sessions", async () => {
  const a = await client();
  const b = await client();
  const [x, y] = await Promise.all([a.add("D0009"), a.add("D0009")]);
  assert.deepEqual([x.total, y.total].sort(), [228, 456]);
  const cart = await a.get("cart");
  assert.equal(cart.items[0].quantity, 2);
  assert.equal((await a.add("D0009", {}, 422)).code, "BUDGET_EXCEEDED");
  assert.equal(
    (await a.patch("D0009", { expectedVersion: 0, quantity: 1 }, 409)).code,
    "STALE_CART",
  );
  assert.equal((await b.get("cart")).total, 0);
  await b.remove("D0009", 404);
  assert.deepEqual(await a.get("cart"), cart);
});

test("invalid inputs, forged prices, identity fields and unauthenticated access fail", async () => {
  await request("/api/restaurants", 401);
  await request("/api/cart", 401);
  await request(items, 401, { dishId: "D0001" });
  const c = await client();
  for (const query of [
    "minSpice=6",
    "maxPrice=-1",
    "excludeAllergens=unlisted",
    "minPrice=50&maxPrice=40",
    "veg=maybe",
    "city=Delhi",
  ]) {
    await c.get("restaurants?" + query, 400);
  }
  for (const body of [
    { quantity: 0 },
    { quantity: 1.5 },
    { quantity: 100 },
    { price: 1 },
    { userId: "other" },
    { constraints: { allergens: ["unlisted"] } },
  ]) {
    await c.add("D0001", body, 400);
  }
  assert.equal((await c.get("cart")).version, 0);
});
