import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import { z } from "zod";
import { createDb } from "../src/db.js";
import { Allergen, City, VegType } from "../src/generated/prisma/enums.js";

const archiveUrl =
  "https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip";
const sha256 =
  "c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f";
const cache = ".local/dataset.zip";

async function loadArchive() {
  let bytes: Uint8Array;
  let downloaded = false;
  try {
    bytes = await readFile(cache);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const response = await fetch(archiveUrl, {
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw Error("Dataset HTTP status " + response.status);
    bytes = new Uint8Array(await response.arrayBuffer());
    downloaded = true;
  }
  if (createHash("sha256").update(bytes).digest("hex") !== sha256)
    throw Error("Unexpected v1 archive checksum. Check " + cache);
  if (downloaded) {
    await mkdir(".local", { recursive: true });
    await writeFile(cache, bytes);
  }
  const files = unzipSync(bytes);
  return (name: string): unknown => {
    const file = files["twiggy_genie_v1/" + name + ".json"];
    if (!file) throw Error("Missing dataset file " + name);
    return JSON.parse(strFromU8(file));
  };
}

const rating = z.number().min(0).max(5);
const restaurantId = z.string().regex(/^R\d{3}$/);
const restaurant = z
  .object({
    id: restaurantId,
    name: z.string().min(1),
    city: z.enum(City),
    cuisine: z.string(),
    description: z.string(),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    rating,
    open_hours: z.string(),
    is_open: z.boolean(),
    price_band: z.int().min(1).max(4),
  })
  .transform(({ open_hours, is_open, price_band, ...row }) => ({
    ...row,
    openHours: open_hours,
    isOpen: is_open,
    priceBand: price_band,
  }));
const dish = z
  .object({
    id: z.string().regex(/^D\d{4}$/),
    restaurant_id: restaurantId,
    name: z.string().min(1),
    veg_type: z.enum(VegType),
    jain_friendly: z.boolean(),
    spice_level: z.int().min(0).max(5),
    allergens: z.array(z.enum(Allergen)),
    price: z.int().positive(),
    prep_minutes: z.int().positive(),
    rating,
  })
  .transform(
    ({
      restaurant_id,
      veg_type,
      jain_friendly,
      spice_level,
      prep_minutes,
      ...row
    }) => ({
      ...row,
      restaurantId: restaurant_id,
      vegType: veg_type,
      jainFriendly: jain_friendly,
      spiceLevel: spice_level,
      prepMinutes: prep_minutes,
    }),
  );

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
} finally {
  await db.$disconnect();
}
