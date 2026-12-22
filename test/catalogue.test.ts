import assert from "node:assert/strict";
import { test } from "node:test";
import { db, evalUser, request } from "./helpers.js";
import { Allergen, City, Diet } from "../src/generated/prisma/enums.js";
import { dishIssue } from "../src/commerce/rules.js";

test("every seeded dish respects all four diets and each listed allergen", async () => {
  const dishes = await db.dish.findMany();
  assert.equal(dishes.length, 3000);
  for (const d of dishes) {
    const permitted = {
      veg: d.vegType === "veg",
      jain: d.vegType === "veg" && d.jainFriendly,
      eggetarian: d.vegType !== "nonveg",
      nonveg: true,
    };
    const base = {
      maxTotal: 5000,
      maxEtaMinutes: null,
      diet: Diet.nonveg,
      allergens: [],
    };
    for (const diet of Object.values(Diet)) {
      assert.equal(
        dishIssue(d, { ...base, diet }) === null,
        permitted[diet],
        d.id + " / " + diet,
      );
    }
    for (const allergen of Object.values(Allergen)) {
      const blocked =
        d.allergens.includes(allergen) ||
        (d.vegType === "egg" && allergen === "egg");
      assert.equal(
        dishIssue(d, { ...base, allergens: [allergen] }) ===
          "ALLERGEN_CONFLICT",
        blocked,
        d.id + " / " + allergen,
      );
    }
  }
});

test("all six cities list only open restaurants and omit untrusted data", async () => {
  const { token } = await evalUser("nonveg");
  const open = await db.restaurant.findMany({
    where: { isOpen: true },
    select: { id: true, city: true },
  });
  for (const city of Object.values(City)) {
    await request(
      "/api/profile",
      200,
      { city, address: "Test address", allergens: [], budget: 1000 },
      token,
      "PATCH",
    );
    const { restaurants } = await request(
      "/api/restaurants?sort=price",
      200,
      undefined,
      token,
    );
    assert.deepEqual(
      restaurants.map((r: { id: string }) => r.id).sort(),
      open
        .filter((r) => r.city === city)
        .map((r) => r.id)
        .sort(),
    );
    let lastPrice = 0;
    for (const r of restaurants) {
      assert.equal(r.locationSource, "city_centroid");
      assert.ok(!("description" in r));
      assert.ok(r.minPrice >= lastPrice);
      lastPrice = r.minPrice;
      assert.equal(r.topDish.price, r.minPrice);
      assert.ok(r.travelMinutes >= 0 && r.travelMinutes < 100);
    }
  }
});
