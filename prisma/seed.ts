import { z } from "zod";
import { createDb } from "../src/db.js";
import { dish, restaurant, loadArchive } from "./dataset.js";

const read = await loadArchive();
const restaurants = z.array(restaurant).length(120).parse(read("restaurants"));
const dishes = z.array(dish).length(3000).parse(read("dishes"));
const menus = new Map(restaurants.map((r) => [r.id, 0]));
for (const d of dishes)
  menus.set(d.restaurantId, (menus.get(d.restaurantId) ?? 0) + 1);
if (
  menus.size !== 120 ||
  [...menus.values()].some((count) => count !== 25) ||
  new Set(dishes.map((d) => d.id)).size !== 3000
) {
  throw Error("Duplicate IDs or incomplete menus in dataset");
}
const db = createDb();
try {
  if (process.argv.includes("--if-empty")) {
    const [restaurantCount, dishCount] = await db.$transaction([
      db.restaurant.count(),
      db.dish.count(),
    ]);
    if (restaurantCount === restaurants.length && dishCount === dishes.length) {
      console.log("Catalogue already seeded.");
    } else if (restaurantCount || dishCount) {
      throw Error(
        "Unexpected partial catalogue. Inspect the target database before running db:seed.",
      );
    } else await seed();
  } else await seed();
} finally {
  await db.$disconnect();
}

async function seed() {
  // Bulk upserts retain foreign keys from existing carts and order history.
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`
      INSERT INTO "Restaurant" SELECT * FROM jsonb_populate_recordset(NULL::"Restaurant",${JSON.stringify(restaurants)}::jsonb)
      ON CONFLICT ("id") DO UPDATE SET
        "name"=EXCLUDED."name", "city"=EXCLUDED."city", "cuisine"=EXCLUDED."cuisine",
        "description"=EXCLUDED."description", "lat"=EXCLUDED."lat", "lng"=EXCLUDED."lng",
        "rating"=EXCLUDED."rating", "openHours"=EXCLUDED."openHours",
        "isOpen"=EXCLUDED."isOpen", "priceBand"=EXCLUDED."priceBand"`;
    await tx.$executeRaw`
      INSERT INTO "Dish" SELECT * FROM jsonb_populate_recordset(NULL::"Dish",${JSON.stringify(dishes)}::jsonb)
      ON CONFLICT ("id") DO UPDATE SET
        "restaurantId"=EXCLUDED."restaurantId", "name"=EXCLUDED."name", "vegType"=EXCLUDED."vegType",
        "jainFriendly"=EXCLUDED."jainFriendly", "spiceLevel"=EXCLUDED."spiceLevel",
        "allergens"=EXCLUDED."allergens", "price"=EXCLUDED."price",
        "prepMinutes"=EXCLUDED."prepMinutes", "rating"=EXCLUDED."rating"`;
  });
  console.log(
    "Seeded %d restaurants and %d dishes across %d cities (%d closed).",
    restaurants.length,
    dishes.length,
    new Set(restaurants.map((r) => r.city)).size,
    restaurants.filter((r) => !r.isOpen).length,
  );
}
