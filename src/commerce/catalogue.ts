import type { PrismaClient } from "../generated/prisma/client.js";
type Reader = Pick<PrismaClient, "user" | "restaurant">;
import type { Filters } from "./input.js";
import {
  CommerceError,
  describeDish,
  describeRestaurant,
  dishIssue,
  effectiveRules,
  narrow,
  noLimits,
  profileSelect,
  restaurantSelect,
} from "./rules.js";

export async function catalogue(
  db: Reader,
  userId: string,
  f: Filters,
  restaurantId?: string,
) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      ...profileSelect,
      cart: {
        select: {
          requestedDiet: true,
          extraAllergens: true,
          maxTotal: true,
          maxEtaMinutes: true,
        },
      },
    },
  });
  let limits = narrow(user.cart ?? noLimits, {
    diet: f.diet,
    allergens: f.excludeAllergens,
    maxTotal: f.maxPrice,
    maxEtaMinutes: f.maxEtaMinutes,
  });
  if (f.veg === "true") limits = narrow(limits, { diet: "veg" });
  const rules = effectiveRules(user, limits);
  // A city contains at most 20 restaurants and 500 dishes in the v1 dataset.
  const listings = await db.restaurant.findMany({
    where: {
      city: user.city,
      ...(restaurantId ? { id: restaurantId } : { isOpen: true }),
    },
    select: {
      ...restaurantSelect,
      dishes: {
        where: {
          price: { gte: f.minPrice, lte: rules.maxTotal },
          spiceLevel: { gte: f.minSpice, lte: f.maxSpice },
          rating: { gte: f.minDishRating },
        },
      },
    },
  });
  if (restaurantId && !listings.length)
    throw new CommerceError(
      404,
      "RESTAURANT_NOT_FOUND",
      "No such restaurant in this city.",
    );
  if (restaurantId && !listings[0]?.isOpen)
    throw new CommerceError(
      409,
      "RESTAURANT_CLOSED",
      "This restaurant is closed.",
    );

  const results = listings.flatMap((row) => {
    const restaurant = describeRestaurant(user, row);
    const matchRestaurant =
      (!f.cuisine || restaurant.cuisine.toLowerCase() === f.cuisine) &&
      restaurant.rating >= (f.minRating ?? 0);
    const matchText = (text: string) =>
      !f.q || text.toLowerCase().includes(f.q);
    const dishes = row.dishes
      .filter(
        (d) =>
          matchRestaurant &&
          !dishIssue(d, rules) &&
          (!f.dishName || d.name.toLowerCase().includes(f.dishName)) &&
          (matchText(row.name) ||
            matchText(row.cuisine) ||
            matchText(d.name)) &&
          (rules.maxEtaMinutes === null ||
            d.prepMinutes + restaurant.travelMinutes <= rules.maxEtaMinutes),
      )
      .map((d) => describeDish(d, restaurant.travelMinutes))
      .sort(
        (a, b) =>
          (f.sort === "price"
            ? a.price - b.price
            : f.sort === "eta"
              ? a.etaMinutes - b.etaMinutes
              : b.rating - a.rating) ||
          a.price - b.price ||
          a.id.localeCompare(b.id),
      );
    if (!restaurantId && dishes.length === 0) return [];
    return [{ ...restaurant, dishes }];
  });
  return { rules, results };
}

export async function searchRestaurants(
  db: PrismaClient,
  userId: string,
  f: Filters,
  includeDishes = false,
) {
  const { rules, results } = await catalogue(db, userId, f);
  const restaurants = results
    .map(({ dishes, ...restaurant }) => ({
      ...restaurant,
      matchedDishCount: dishes.length,
      minPrice: Math.min(...dishes.map((d) => d.price)),
      minEtaMinutes: Math.min(...dishes.map((d) => d.etaMinutes)),
      topDish: dishes[0]!,
      ...(includeDishes ? { dishes } : {}),
    }))
    .sort(
      (a, b) =>
        (f.sort === "price"
          ? a.minPrice - b.minPrice
          : f.sort === "eta"
            ? a.minEtaMinutes - b.minEtaMinutes
            : b.rating - a.rating) ||
        a.minEtaMinutes - b.minEtaMinutes ||
        a.id.localeCompare(b.id),
    );
  return { rules, restaurants };
}
export async function getMenu(
  db: Reader,
  userId: string,
  id: string,
  f: Filters,
) {
  const { rules, results } = await catalogue(db, userId, f, id);
  const { dishes, ...restaurant } = results[0]!;
  return { restaurant, rules, dishes };
}
