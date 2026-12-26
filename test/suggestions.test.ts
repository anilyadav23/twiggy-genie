import assert from "node:assert/strict";
import { test } from "node:test";
import { mealAt } from "../src/genie/meal.js";
import {
  rankOffers,
  mealFor,
  type Candidate,
  type Context,
} from "../src/genie/suggestions.js";
import { weatherReader } from "../src/genie/weather.js";

function dish(id: string, name: string): Candidate {
  return {
    restaurant: "Test",
    cuisine: "South Indian",
    dish: {
      id,
      name,
      restaurantId: "R001",
      price: 150,
      vegType: "veg",
      jainFriendly: true,
      allergens: [],
      spiceLevel: 1,
      prepMinutes: 12,
      etaMinutes: 20,
      rating: 4.5,
    },
  };
}
const empty: Context = { city: "Bengaluru", past: [], weather: null };
test("Indian mealtimes use the city clock across UTC midnight and respect explicit requests", () => {
  for (const [iso, meal] of [
    ["23:29", "late-night bite"],
    ["23:30", "breakfast"],
    ["05:29", "breakfast"],
    ["05:30", "lunch"],
    ["10:30", "evening snack"],
    ["13:30", "dinner"],
    ["17:30", "late-night bite"],
  ] as const)
    assert.equal(mealAt(new Date("2026-01-01T" + iso + ":00Z")), meal);
  assert.equal(
    mealFor("suggest dinner", new Date("2026-01-01T05:30:00Z")),
    "dinner",
  );
});
test("a hot day, rain and cold move different dishes up, with readable reasons and no size duplicates", () => {
  const dishes = [
    dish("D0001", "Jeera Rice"),
    dish("D0002", "Quinoa Salad"),
    dish("D0003", "Dal Makhani"),
    dish("D0004", "Idli Sambar"),
    dish("D0005", "Idli Sambar (Combo)"),
  ];
  const top = (weather: Context["weather"]) =>
    rankOffers(dishes, { ...empty, weather }, "suggest", "lunch")[0]!;
  assert.equal(top(null).dish.name, "Jeera Rice");
  assert.equal(
    top({ source: "Open-Meteo", temperature: 36, rainy: false }).dish.name,
    "Quinoa Salad",
  );
  assert.equal(
    top({ source: "MET Norway", temperature: 16, rainy: false }).dish.name,
    "Dal Makhani",
  );
  const rainy = rankOffers(
    dishes.slice(3),
    {
      ...empty,
      weather: { source: "Open-Meteo", temperature: 24, rainy: true },
    },
    "suggest",
    "breakfast",
  );
  assert.equal(rainy.length, 1);
  assert.match(rainy[0]!.reason!, /rainy/);
  assert.equal(
    rankOffers(dishes, empty, "suggest", "breakfast")[0]!.dish.name,
    "Idli Sambar",
  );
});
test("frequent dishes outrank a recent one-off, last delivery stays distinct", () => {
  const candidates = [
    dish("D0001", "Jeera Rice"),
    dish("D0002", "Idli Sambar"),
  ];
  const past = ["D0001", "D0002", "D0002"].map((dishId) => ({
    restaurant: { cuisine: "South Indian" },
    items: [{ dishId }],
  }));
  const picks = (kind: "usual" | "last" | "suggest") =>
    rankOffers(candidates, { ...empty, past }, kind, "dinner");
  assert.equal(picks("usual")[0]!.dish.id, "D0002");
  assert.match(picks("usual")[0]!.reason!, /2 times/);
  assert.equal(picks("last")[0]!.dish.id, "D0001");
  assert.equal(picks("suggest")[0]!.dish.id, "D0002");
});
test("weather fetches only fixed coordinates, coalesces by city and rejects stale or malformed responses", async () => {
  let now = 1800000000000;
  let calls = 0;
  const read = weatherReader(
    async (input) => {
      const url = new URL(String(input));
      if (url.hostname === "api.met.no")
        return new Response(null, { status: 503 });
      assert.deepEqual(
        [...url.searchParams.keys()],
        ["latitude", "longitude", "current", "timeformat"],
      );
      calls++;
      return Response.json({
        current: { time: 1800000000, temperature_2m: 25, precipitation: 0.1 },
      });
    },
    () => now,
  );
  const [first] = await Promise.all([read("Bengaluru"), read("Bengaluru")]);
  assert.deepEqual(first, {
    source: "Open-Meteo",
    temperature: 25,
    rainy: true,
  });
  await read("Bengaluru");
  assert.equal(calls, 1);
  await read("Pune");
  assert.equal(calls, 2);
  now += 3600000;
  assert.equal(await read("Bengaluru"), null);
  assert.equal(await read("Bengaluru"), null);
  assert.equal(calls, 3);
  const bad = weatherReader(async () =>
    Response.json({ current: { temperature_2m: null } }),
  );
  assert.equal(await bad("Delhi"), null);
  const offline = weatherReader(async () => {
    throw new Error("offline");
  });
  assert.equal(await offline("Mumbai"), null);
});
test("when current conditions fail, use only the applicable MET forecast hour and respect expiry", async () => {
  const start = Date.parse("2026-01-01T05:00:00Z");
  let time = start;
  const requests: string[] = [];
  const read = weatherReader(
    async (input) => {
      const url = new URL(String(input));
      if (url.hostname === "api.open-meteo.com")
        return new Response(null, { status: 429 });
      requests.push(url.href);
      return Response.json(
        {
          properties: {
            timeseries: [0, 1].map((i) => ({
              time: new Date(start + i * 3600000).toISOString(),
              data: {
                instant: { details: { air_temperature: 21 + i } },
                next_1_hours: { details: { precipitation_amount: i } },
              },
            })),
          },
        },
        { headers: { expires: new Date(start + 3 * 3600000).toUTCString() } },
      );
    },
    () => time,
  );
  assert.deepEqual(await read("Bengaluru"), {
    source: "MET Norway",
    temperature: 21,
    rainy: false,
  });
  time += 3600000;
  assert.deepEqual(await read("Bengaluru"), {
    source: "MET Norway",
    temperature: 22,
    rainy: true,
  });
  time += 3600000;
  assert.equal(await read("Bengaluru"), null);
  assert.deepEqual(requests, [
    "https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=12.9680&lon=77.5871",
  ]);
});
