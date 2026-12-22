import { z } from "zod";
import { Allergen, City, Diet } from "./generated/prisma/enums.js";

const aliases: Record<string, string> = {
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  tree_nuts: "tree_nut",
  eggs: "egg",
  milk: "dairy",
  soya: "soy",
};
export const allergen = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) => {
    const key = value.replace(/[ -]+/g, "_");
    return Object.hasOwn(aliases, key) ? aliases[key] : key;
  })
  .pipe(z.enum(Allergen));

const city = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) =>
    Object.values(City).find((name) => name.toLowerCase() === value),
  )
  .pipe(z.enum(City));

const preferences = {
  city,
  diet: z.enum(Diet),
  allergens: z
    .array(allergen)
    .max(30)
    .transform((value) => [...new Set(value)]),
  budget: z.int().positive().max(2147483647),
};
const location = {
  address: z.string().trim().min(1).max(500),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
};
function paired(value: { lat?: number; lng?: number }) {
  return (value.lat === undefined) === (value.lng === undefined);
}

export const login = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(12).max(128),
});
export const signup = z
  .strictObject({
    ...login.shape,
    ...preferences,
    ...location,
    budget: preferences.budget.default(500),
    allergens: preferences.allergens.default([]),
  })
  .refine(paired, "Provide lat and lng together");

export const evalProfile = z.strictObject({
  ...preferences,
  budget: preferences.budget.default(500),
  allergens: preferences.allergens.default([]),
});

export const updateProfile = z
  .strictObject({ ...preferences, ...location })
  .partial()
  .refine(
    (value) => Object.keys(value).length > 0,
    "At least one field is required",
  )
  .refine(paired, "Provide lat and lng together")
  .refine(
    (value) => !value.city || !!value.address,
    "Include the delivery address when setting the city",
  )
  .transform((value) =>
    value.address && value.lat === undefined
      ? { ...value, lat: null, lng: null }
      : value,
  );

export const publicProfile = {
  id: true,
  email: true,
  city: true,
  address: true,
  lat: true,
  lng: true,
  diet: true,
  allergens: true,
  budget: true,
  isEval: true,
} as const;
