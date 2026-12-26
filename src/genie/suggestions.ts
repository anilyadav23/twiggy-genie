import type { PrismaClient } from "../generated/prisma/client.js";
import { mealAt, type Meal } from "./meal.js";
import type { Offer } from "./protocol.js";
import { cityWeather, type Weather } from "./weather.js";

export type RequestKind = "usual" | "last" | "suggest";
export function requestKind(message: string): RequestKind | undefined {
  if (
    /^(?:show me |give me |any |what about )?(?:breakfast|lunch|dinner|evening snack|late-night bite)(?: ideas| options| please| today)?$/.test(
      message,
    ) ||
    /^(?:i am hungry|i'm hungry|i’m hungry|what's good (?:now|today)|what to eat|kya khana chahiye)$/.test(
      message,
    )
  )
    return "suggest";
  if (
    /\b(last (?:order|time|delivery)|what did i order last|order again|reorder|pichli baar|same as before)\b/.test(
      message,
    )
  )
    return "last";
  if (
    /\b(?:(?:my|the) (?:usual|favou?rites?|regular)|usual (?:order|meal)|what do i usually|mera usual|wahi purana)\b/.test(
      message,
    )
  )
    return "usual";
  if (
    /\b(?:suggest(?:ions?| karo)?|recommend(?:ations?)?|surprise me|picks for (?:me|now)|what (?:should|can) i (?:eat|order|have)|weather|barish|baarish|kya khaun|kya khau|past orders|order history)\b/.test(
      message,
    )
  )
    return "suggest";
}

export function mealFor(message: string, date = new Date()): Meal {
  const requested = message.match(
    /\b(breakfast|lunch|dinner|evening snack|late-night bite)\b/,
  )?.[1];
  return (requested as Meal | undefined) ?? mealAt(date);
}

const pairings: Record<Meal, RegExp> = {
  breakfast: /idli|upma|dosa|medu vada|paratha|chole bhature/i,
  lunch: /thali|rice|biryani|bowl|salad|khichdi|dal makhani/i,
  "evening snack": /vada|puri|dabeli|roll|pav bhaji|chaat|chikki|brownie/i,
  dinner: /butter|kadai|biryani|curry|noodles|thali|rogan josh|dal makhani/i,
  "late-night bite": /khichdi|roll|idli|noodles|brownie|dosa/i,
};
export type Candidate = Offer & { cuisine: string };
type PastMeal = {
  restaurant: { cuisine: string };
  items: { dishId: string }[];
};
export type Context = {
  city: string;
  weather: Weather | null;
  past: PastMeal[];
};

export async function readContext(
  db: PrismaClient,
  userId: string,
  kind: RequestKind,
): Promise<Context> {
  const { city } = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { city: true },
  });
  const [past, weather] = await Promise.all([
    db.order.findMany({
      where: { userId, city, status: "DELIVERED" },
      select: {
        restaurant: { select: { cuisine: true } },
        items: { select: { dishId: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 30,
    }),
    kind === "suggest" && process.env.ENABLE_WEATHER !== "false"
      ? cityWeather(city)
      : null,
  ]);
  return { city, weather, past };
}

function weatherMatch(name: string, weather: Weather | null) {
  if (!weather) return;
  if (weather.rainy)
    return /vada|pav bhaji|noodles|manchurian|sambar|dosa|bhature/i.test(name)
      ? "A warm pick for rainy weather"
      : undefined;
  if (
    weather.temperature >= 30 &&
    /salad|fruit custard|rasmalai|lemon rice|sprouts|bhel/i.test(name)
  )
    return "A lighter pick for the heat";
  if (
    weather.temperature <= 20 &&
    /khichdi|paratha|dal makhani|sambar|curry|biryani|noodles/i.test(name)
  )
    return "Something warm for a cool day";
}

// Only rank the currently eligible dishes returned by MCP. A large quantity counts
// as one order so a single group meal cannot outweigh a repeatedly ordered dish.
export function rankOffers(
  candidates: Candidate[],
  context: Context,
  kind: RequestKind,
  meal: Meal,
) {
  const { past, weather } = context;
  const dishCounts = new Map<string, number>();
  const cuisineCounts = new Map<string, number>();
  for (const { restaurant, items } of past) {
    cuisineCounts.set(
      restaurant.cuisine,
      (cuisineCounts.get(restaurant.cuisine) ?? 0) + 1,
    );
    for (const { dishId } of items)
      dishCounts.set(dishId, (dishCounts.get(dishId) ?? 0) + 1);
  }
  const ranked = candidates
    .flatMap(({ dish, restaurant, cuisine }) => {
      const count = dishCounts.get(dish.id) ?? 0;
      if (kind === "usual" && !count) return [];
      if (kind === "last" && !past[0]?.items.some((i) => i.dishId === dish.id))
        return [];
      const reasons: string[] = [];
      if (kind === "last") reasons.push("From your last delivery");
      else if (count)
        reasons.push(
          count === 1
            ? "You ordered this before"
            : "Ordered " + count + " times",
        );
      const frequency = cuisineCounts.get(cuisine) ?? 0;
      let score = count;
      if (kind === "suggest") {
        score = Math.min(6, count * 3) + Math.min(2, frequency * 0.5);
        if (!count && frequency >= 2)
          reasons.push("You often choose " + cuisine);
        const weatherReason = weatherMatch(dish.name, weather);
        if (weatherReason) {
          score += 3;
          reasons.push(weatherReason);
        }
        if (pairings[meal].test(dish.name)) {
          score += 4;
          reasons.push("A good fit for " + meal);
        }
      }
      return [
        {
          score,
          dish,
          restaurant,
          reason:
            reasons.slice(0, 2).join(" · ") ||
            "Fits your preferences and budget",
        },
      ];
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.dish.rating - a.dish.rating ||
        a.dish.etaMinutes - b.dish.etaMinutes ||
        a.dish.price - b.dish.price ||
        a.dish.id.localeCompare(b.dish.id),
    );
  const picks: Offer[] = [];
  const seen = new Set<string>();
  for (const { dish, restaurant, reason } of ranked) {
    const family = dish.name
      .replace(/\s+\((?:Combo|Regular|Special|Large)\)$/i, "")
      .toLowerCase();
    if (kind === "suggest" && seen.has(family)) continue;
    seen.add(family);
    picks.push({ dish, restaurant, reason });
    if (picks.length === 3) break;
  }
  return picks;
}
