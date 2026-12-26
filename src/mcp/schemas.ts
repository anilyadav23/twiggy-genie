import { z } from "zod";
import {
  Allergen,
  City,
  Diet,
  OrderStatus,
  VegType,
} from "../generated/prisma/enums.js";
import { dishId, restaurantId } from "../commerce/input.js";

const money = z.int().positive().max(2147483647);
const rating = z.number().min(0).max(5);
const spice = z.int().min(0).max(5);
const allergens = z.array(z.enum(Allergen)).max(30);
const term = z.string().trim().min(1).max(100).toLowerCase();
const diet = z.enum(Diet);

const commonFilters = z.strictObject({
  q: term.optional().describe("Restaurant, cuisine or dish name"),
  dishName: term
    .optional()
    .describe(
      "Require this text in the dish name. Use this for dish-specific requests, even when the restaurant shares the name.",
    ),
  cuisine: term.optional(),
  veg: z
    .boolean()
    .optional()
    .describe(
      "True limits results to vegetarian dishes. False preserves the saved diet.",
    ),
  diet: diet.optional(),
  excludeAllergens: allergens.optional(),
  minPrice: money.optional(),
  maxPrice: money.optional().describe("Inclusive per-serving price in INR"),
  minRating: rating.optional().describe("Minimum restaurant rating"),
  minDishRating: rating.optional(),
  minSpice: spice.optional(),
  maxSpice: spice.optional(),
  maxEtaMinutes: z.int().positive().optional(),
  sort: z.enum(["rating", "price", "eta"]).default("rating"),
});
export const searchInput = commonFilters.extend({
  includeDishes: z
    .boolean()
    .optional()
    .describe(
      "Include all currently eligible dishes for ranking. Omit for a compact response.",
    ),
});
export const menuInput = commonFilters.extend({ restaurantId });
export const cartInput = z.strictObject({
  action: z.enum(["add", "set", "swap", "remove", "clear"]).default("add"),
  dishId: dishId
    .optional()
    .describe("Required except for clear. For swap, the original dish ID."),
  quantity: z
    .int()
    .min(1)
    .max(99)
    .optional()
    .describe("Increment for add (default 1), absolute for set or swap."),
  replacementDishId: dishId.optional().describe("Required for swap only"),
  expectedVersion: z.int().nonnegative().max(2147483647).optional(),
  constraints: z
    .strictObject({
      diet: diet.optional(),
      allergens: allergens.optional(),
      maxTotal: money.optional(),
      maxEtaMinutes: z.int().positive().max(2147483647).optional(),
    })
    .optional()
    .describe(
      "Carry stricter restrictions into this order. maxTotal is the inclusive whole-cart cap in INR.",
    ),
});

const rules = z.strictObject({
  diet,
  allergens,
  maxTotal: money,
  maxEtaMinutes: z.int().positive().nullable(),
});
const restaurant = z.strictObject({
  id: restaurantId,
  name: z.string(),
  city: z.enum(City),
  cuisine: z.string(),
  rating,
  openHours: z.string(),
  isOpen: z.boolean(),
  priceBand: z.int().min(1).max(4),
  distanceKm: z.number().nonnegative(),
  travelMinutes: z.int().nonnegative(),
  locationSource: z.enum(["profile", "city_centroid"]),
});
const dish = z.strictObject({
  id: dishId,
  restaurantId,
  name: z.string(),
  price: money,
  rating,
  vegType: z.enum(VegType),
  jainFriendly: z.boolean(),
  spiceLevel: spice,
  allergens,
  prepMinutes: z.int().positive(),
  etaMinutes: z.int().positive(),
});
export const searchOutput = z.strictObject({
  rules,
  restaurants: z.array(
    restaurant.extend({
      matchedDishCount: z.int().positive(),
      minPrice: money,
      minEtaMinutes: z.int().positive(),
      topDish: dish,
      dishes: z.array(dish).optional(),
    }),
  ),
});
export const menuOutput = z.strictObject({
  rules,
  restaurant,
  dishes: z.array(dish),
});
export const cartOutput = z.strictObject({
  version: z.int().nonnegative(),
  restaurant: restaurant.nullable(),
  items: z.array(
    z.strictObject({ dish, quantity: z.int().positive(), lineTotal: money }),
  ),
  total: z.int().nonnegative(),
  etaMinutes: z.int().positive().nullable(),
  rules,
  issues: z.array(
    z.strictObject({ code: z.string(), dishId: dishId.optional() }),
  ),
  valid: z.boolean(),
  requiresExtraConfirmation: z.boolean(),
});
const destination = z.strictObject({ city: z.enum(City), address: z.string() });
export const previewOutput = cartOutput.extend({
  confirmationId: z.uuid(),
  expiresAt: z.iso.datetime(),
  delivery: destination,
});
export const orderInput = z.strictObject({ orderId: z.uuid() });
export const receipt = destination.extend({
  orderId: z.uuid(),
  restaurantId,
  restaurant: z.strictObject({ name: z.string() }),
  total: money,
  etaMinutes: z.int().positive(),
  status: z.enum(OrderStatus),
  createdAt: z.iso.datetime(),
  items: z.array(
    z.strictObject({
      dishId,
      name: z.string(),
      unitPrice: money,
      quantity: z.int().positive(),
    }),
  ),
  canCancel: z.boolean(),
  remainingMinutes: z.int().nonnegative(),
});
const challenge = z.strictObject({
  status: z.literal("EXTRA_CONFIRMATION_REQUIRED"),
  confirmationId: z.uuid(),
  challengeId: z.uuid(),
  total: money,
  expiresAt: z.iso.datetime(),
  message: z.string(),
});
// MCP requires a root object. Validate the exact branch as well as advertising both sets of fields.
export const placementOutput = z
  .strictObject({
    ...receipt.partial().shape,
    ...challenge.partial().shape,
    status: z.enum(["PLACED", "EXTRA_CONFIRMATION_REQUIRED"]),
    total: money,
  })
  .refine(
    (result) =>
      (result.status === "PLACED" ? receipt : challenge).safeParse(result)
        .success,
    "Expected a placed order or a separate approval challenge",
  );
