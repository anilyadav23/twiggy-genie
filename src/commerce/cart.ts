import type { Dish, Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { Edit } from "./input.js";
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
  type Limits,
  type Listing,
  type Profile,
  type Restrictions,
} from "./rules.js";

type Line = { quantity: number; dish: Dish };
type State = {
  version: number;
  restaurant: Listing | null;
  items: Line[];
  limits: Limits;
};
type Issue = { code: string; dishId?: string };

export async function lockAccount(
  tx: Prisma.TransactionClient,
  userId: string,
) {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id"=${userId}::uuid FOR UPDATE`;
}

export async function readCart(tx: Prisma.TransactionClient, userId: string) {
  const { cart, ...profile } = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      ...profileSelect,
      profileVersion: true,
      address: true,
      isEval: true,
      cart: {
        include: {
          restaurant: { select: restaurantSelect },
          items: {
            select: { quantity: true, dish: true },
            orderBy: { dishId: "asc" },
          },
        },
      },
    },
  });
  if (!cart) throw new CommerceError(404, "CART_NOT_FOUND", "Cart is missing.");
  const { version, restaurant, items } = cart;
  return {
    profile,
    state: { version, restaurant, items, limits: narrow(cart) },
  };
}

// Recompute from database prices and profile on every read and before any write.
export function summarizeCart(profile: Profile, state: State) {
  const rules = effectiveRules(profile, state.limits);
  const restaurant =
    state.restaurant && describeRestaurant(profile, state.restaurant);
  const issues: Issue[] = [];
  if (restaurant && !restaurant.isOpen)
    issues.push({ code: "RESTAURANT_CLOSED" });
  if (restaurant && restaurant.city !== profile.city)
    issues.push({ code: "OUTSIDE_CITY" });
  const items = state.items.map(({ quantity, dish }) => {
    const problem = dishIssue(dish, rules);
    if (problem) issues.push({ code: problem, dishId: dish.id });
    if (quantity > 99) issues.push({ code: "QUANTITY_LIMIT", dishId: dish.id });
    return {
      dish: describeDish(dish, restaurant?.travelMinutes ?? 0),
      quantity,
      lineTotal: quantity * dish.price,
    };
  });
  const total = items.reduce((sum, item) => sum + item.lineTotal, 0);
  const etaMinutes = items.length
    ? Math.max(...items.map((i) => i.dish.etaMinutes))
    : null;
  if (total > rules.maxTotal) issues.push({ code: "BUDGET_EXCEEDED" });
  if (
    etaMinutes !== null &&
    rules.maxEtaMinutes !== null &&
    etaMinutes > rules.maxEtaMinutes
  )
    issues.push({ code: "ETA_EXCEEDED" });
  return {
    version: state.version,
    restaurant,
    items,
    total,
    etaMinutes,
    rules,
    issues,
    valid: issues.length === 0,
    requiresExtraConfirmation: total > 2000,
  };
}

export function viewCart(db: PrismaClient, userId: string) {
  return db.$transaction(
    async (tx) => {
      const { profile, state } = await readCart(tx, userId);
      return summarizeCart(profile, state);
    },
    { isolationLevel: "RepeatableRead" },
  );
}

// Bind a newly declared restriction to an existing shared cart, including
// quotes issued before this turn. Do not change the saved profile or items.
export async function tightenCart(
  db: PrismaClient,
  userId: string,
  requested: Pick<Restrictions, "diet" | "allergens">,
) {
  await db.$transaction(async (tx) => {
    await lockAccount(tx, userId);
    const cart = await tx.cart.findUniqueOrThrow({ where: { userId } });
    if (!cart.restaurantId) return;
    const next = narrow(cart, requested);
    if (
      next.requestedDiet === cart.requestedDiet &&
      next.extraAllergens.length === cart.extraAllergens.length
    )
      return;
    await tx.cart.update({
      where: { userId },
      data: { ...next, version: { increment: 1 } },
    });
  });
}

async function propose(
  tx: Prisma.TransactionClient,
  current: State,
  edit: Edit,
): Promise<State> {
  const next: State = { ...current, version: current.version + 1 };
  const empty = { ...next, restaurant: null, items: [], limits: noLimits };
  if (edit.action === "clear") return empty;
  const existing = current.items.find((i) => i.dish.id === edit.dishId);
  if (edit.action !== "add" && !existing)
    throw new CommerceError(404, "ITEM_NOT_FOUND", "Dish is not in your cart.");
  const remaining = current.items.filter((i) => i.dish.id !== edit.dishId);
  if (edit.action === "remove")
    return remaining.length ? { ...next, items: remaining } : empty;

  const wanted =
    edit.action === "change"
      ? (edit.replacementDishId ?? edit.dishId)
      : edit.dishId;
  const result = await tx.dish.findUnique({
    where: { id: wanted },
    include: { restaurant: { select: restaurantSelect } },
  });
  if (!result)
    throw new CommerceError(404, "DISH_NOT_FOUND", "Dish not found.");
  const { restaurant, ...dish } = result;
  if (current.restaurant && restaurant.id !== current.restaurant.id)
    throw new CommerceError(
      409,
      "RESTAURANT_MISMATCH",
      "Clear your cart before switching restaurants.",
    );
  if (remaining.some((i) => i.dish.id === wanted))
    throw new CommerceError(
      409,
      "DUPLICATE_REPLACEMENT",
      "Replacement is already in the cart. Update its quantity instead.",
    );
  const quantity =
    edit.action === "add"
      ? (existing?.quantity ?? 0) + edit.quantity
      : (edit.quantity ?? existing!.quantity);
  const items = [...remaining, { dish, quantity }].sort((a, b) =>
    a.dish.id.localeCompare(b.dish.id),
  );
  return {
    ...next,
    restaurant,
    items,
    limits: narrow(current.limits, edit.constraints),
  };
}

export function editCart(db: PrismaClient, userId: string, edit: Edit) {
  return db.$transaction(async (tx) => {
    // All edits for an account serialize with each other and with profile updates.
    await lockAccount(tx, userId);
    return editLockedCart(tx, userId, edit);
  });
}

// Caller must hold the owner's account lock, including when authorizing a guest.
export async function editLockedCart(
  tx: Prisma.TransactionClient,
  userId: string,
  edit: Edit,
) {
  const { profile, state } = await readCart(tx, userId);
  if (
    edit.expectedVersion !== undefined &&
    edit.expectedVersion !== state.version
  )
    throw new CommerceError(409, "STALE_CART", "Refresh the cart and retry.", {
      version: state.version,
    });

  const next = await propose(tx, state, edit);
  const summary = summarizeCart(profile, next);
  // Deletion stays available if a changed profile or closure invalidates multiple lines.
  const first = summary.issues[0];
  if (first && edit.action !== "remove" && edit.action !== "clear") {
    throw new CommerceError(422, first.code, "Cart change rejected.", {
      issues: summary.issues,
      proposedTotal: summary.total,
      requiresExtraConfirmation: summary.requiresExtraConfirmation,
      etaMinutes: summary.etaMinutes,
      rules: summary.rules,
    });
  }
  // A cart has at most 25 distinct dishes. Persist the validated snapshot atomically.
  await tx.cartItem.deleteMany({ where: { userId } });
  await tx.cart.update({
    where: { userId },
    data: {
      restaurantId: next.restaurant?.id ?? null,
      ...(!next.items.length ? { groupHash: null, groupUntil: null } : {}),
      version: next.version,
      ...next.limits,
    },
  });
  if (next.items.length)
    await tx.cartItem.createMany({
      data: next.items.map(({ dish, quantity }) => ({
        userId,
        restaurantId: dish.restaurantId,
        dishId: dish.id,
        quantity,
      })),
    });
  return summary;
}
