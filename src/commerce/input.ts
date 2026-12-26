import { z } from "zod";
import { Diet } from "../generated/prisma/enums.js";
import { allergen } from "../profiles.js";

export const restaurantId = z.string().regex(/^R\d{3}$/);
export const dishId = z.string().regex(/^D\d{4}$/);
const positive = z.int().positive().max(2147483647);
const integer = z.string().regex(/^\d+$/).transform(Number).pipe(positive);
const rating = z
  .string()
  .regex(/^\d(?:\.\d+)?$/)
  .transform(Number)
  .pipe(z.number().min(0).max(5));
const spice = z
  .string()
  .regex(/^[0-5]$/)
  .transform(Number);
const term = z.string().trim().min(1).max(100).toLowerCase();
export const filters = z
  .strictObject({
    q: term.optional(),
    dishName: term.optional(),
    cuisine: term.optional(),
    veg: z.enum(["true", "false"]).optional(),
    diet: z.enum(Diet).optional(),
    excludeAllergens: z
      .string()
      .max(300)
      .transform((s) => s.split(","))
      .pipe(z.array(allergen))
      .optional(),
    minPrice: integer.optional(),
    maxPrice: integer.optional(),
    minRating: rating.optional(),
    minDishRating: rating.optional(),
    minSpice: spice.optional(),
    maxSpice: spice.optional(),
    maxEtaMinutes: integer.optional(),
    sort: z.enum(["rating", "price", "eta"]).default("rating"),
  })
  .refine(
    (f) =>
      (f.minPrice ?? 0) <= (f.maxPrice ?? Infinity) &&
      (f.minSpice ?? 0) <= (f.maxSpice ?? 5),
    "Invalid filter range",
  );
export type Filters = z.infer<typeof filters>;

const restrictions = z.strictObject({
  diet: z.enum(Diet).optional(),
  allergens: z.array(allergen).max(30).optional(),
  maxTotal: positive.optional(),
  maxEtaMinutes: positive.optional(),
});
const quantity = z.int().min(1).max(99);
const version = z.int().nonnegative().max(2147483647);
const editFields = {
  constraints: restrictions.optional(),
  expectedVersion: version.optional(),
};
export const add = z.strictObject({
  dishId,
  quantity: quantity.default(1),
  ...editFields,
});
export const change = z
  .strictObject({
    quantity: quantity.optional(),
    replacementDishId: dishId.optional(),
    ...editFields,
  })
  .refine(
    (v) => v.quantity !== undefined || v.replacementDishId !== undefined,
    "Specify quantity or replacementDishId",
  );
export const remove = z.strictObject({
  expectedVersion: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(version)
    .optional(),
});

export type Edit =
  | ({ action: "add" } & z.infer<typeof add>)
  | ({ action: "change"; dishId: string } & z.infer<typeof change>)
  | ({ action: "remove"; dishId: string } & z.infer<typeof remove>)
  | ({ action: "clear" } & z.infer<typeof remove>);
