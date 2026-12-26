import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { lockAccount, readCart, summarizeCart } from "./cart.js";
import { CommerceError, noLimits } from "./rules.js";
import { orderSelect, orderResponse } from "./orders.js";

export const placement = z.strictObject({
  confirmationId: z.uuid(),
  confirmed: z.literal(true),
  challengeId: z.uuid().optional(),
});
const quoteLifetimeMs = 5 * 60_000;

async function checkoutCart(tx: Prisma.TransactionClient, userId: string) {
  // Account already locked. Hold catalogue rows stable through validation and commit.
  await tx.$queryRaw`SELECT r.id FROM "Restaurant" r JOIN "Cart" c ON c."restaurantId"=r.id
    WHERE c."userId"=${userId}::uuid FOR SHARE OF r`;
  await tx.$queryRaw`SELECT d.id FROM "Dish" d JOIN "CartItem" i ON i."dishId"=d.id
    WHERE i."userId"=${userId}::uuid ORDER BY d.id FOR SHARE OF d`;
  const { profile, state } = await readCart(tx, userId);
  const cart = summarizeCart(profile, state);
  if (!cart.restaurant || !cart.items.length || cart.etaMinutes === null)
    throw new CommerceError(409, "EMPTY_CART", "Add an item before checkout.");
  if (cart.issues[0])
    throw new CommerceError(
      422,
      cart.issues[0].code,
      "Resolve the cart issues before checkout.",
      { issues: cart.issues },
    );
  const address =
    profile.address ??
    (profile.isEval ? "Evaluation delivery in " + profile.city : null);
  if (!address)
    throw new CommerceError(422, "ADDRESS_REQUIRED", "Add a delivery address.");
  const delivery = { city: profile.city, address };
  // Include individual prices, item identities and ETA even when the total stays the same.
  const quoteDigest = createHash("sha256")
    .update(JSON.stringify({ cart, delivery }))
    .digest("hex");
  return {
    cart,
    delivery,
    quoteDigest,
    profileVersion: profile.profileVersion,
    restaurantId: cart.restaurant.id,
    etaMinutes: cart.etaMinutes,
  };
}

export function previewOrder(db: PrismaClient, userId: string) {
  return db.$transaction(async (tx) => {
    await lockAccount(tx, userId);
    const { cart, delivery, quoteDigest, profileVersion } = await checkoutCart(
      tx,
      userId,
    );
    const createdAt = new Date();
    const { id, expiresAt } = await tx.confirmation.create({
      data: {
        userId,
        cartVersion: cart.version,
        profileVersion,
        quoteDigest,
        total: cart.total,
        createdAt,
        expiresAt: new Date(createdAt.getTime() + quoteLifetimeMs),
      },
      select: { id: true, expiresAt: true },
    });
    return { confirmationId: id, expiresAt, delivery, ...cart };
  });
}

function stale() {
  return new CommerceError(
    409,
    "STALE_CONFIRMATION",
    "The quote changed. Preview the order again.",
  );
}
function expired() {
  return new CommerceError(
    410,
    "EXPIRED_CONFIRMATION",
    "The quote expired. Preview the order again.",
  );
}

export function placeOrder(
  db: PrismaClient,
  userId: string,
  input: z.infer<typeof placement>,
) {
  const { confirmationId, challengeId } = placement.parse(input);
  return db.$transaction(async (tx) => {
    await lockAccount(tx, userId);
    const quote = await tx.confirmation.findUnique({
      where: { userId_id: { userId, id: confirmationId } },
    });
    if (!quote)
      throw new CommerceError(
        404,
        "CONFIRMATION_NOT_FOUND",
        "Confirmation not found.",
      );
    if (quote.consumedAt)
      throw new CommerceError(
        409,
        "USED_CONFIRMATION",
        "This confirmation has already been used.",
      );
    if (quote.expiresAt.getTime() <= Date.now()) throw expired();
    const {
      cart,
      delivery,
      quoteDigest,
      profileVersion,
      restaurantId,
      etaMinutes,
    } = await checkoutCart(tx, userId);
    if (
      quote.profileVersion !== profileVersion ||
      quote.cartVersion !== cart.version ||
      quote.total !== cart.total ||
      quote.quoteDigest !== quoteDigest
    )
      throw stale();

    if (challengeId && challengeId !== quote.challengeId)
      throw new CommerceError(
        409,
        "INVALID_CHALLENGE",
        "Use the second confirmation for this quote.",
      );
    if (cart.requiresExtraConfirmation && !challengeId) {
      // Replaying the first approval only returns the same challenge.
      const id = quote.challengeId ?? randomUUID();
      if (!quote.challengeId)
        await tx.confirmation.update({
          where: { id: confirmationId },
          data: { challengeId: id },
        });
      return {
        status: "EXTRA_CONFIRMATION_REQUIRED" as const,
        confirmationId,
        challengeId: id,
        total: cart.total,
        expiresAt: quote.expiresAt,
        message:
          "The total exceeds INR 2,000. Ask for a second explicit approval.",
      };
    }

    const now = new Date();
    const claimed = await tx.confirmation.updateMany({
      where: {
        id: confirmationId,
        userId,
        consumedAt: null,
        expiresAt: { gt: now },
      },
      data: {
        consumedAt: now,
        extraApprovedAt: cart.requiresExtraConfirmation ? now : null,
      },
    });
    if (claimed.count !== 1) throw expired();
    const order = await tx.order.create({
      data: {
        userId,
        restaurantId,
        confirmationId,
        ...delivery,
        total: cart.total,
        etaMinutes,
        createdAt: now,
      },
      select: { id: true },
    });
    await tx.orderItem.createMany({
      data: cart.items.map(({ dish, quantity }) => ({
        orderId: order.id,
        restaurantId,
        dishId: dish.id,
        name: dish.name,
        unitPrice: dish.price,
        quantity,
      })),
    });
    await tx.cartItem.deleteMany({ where: { userId } });
    await tx.cart.update({
      where: { userId },
      data: {
        restaurantId: null,
        groupHash: null,
        groupUntil: null,
        version: { increment: 1 },
        ...noLimits,
      },
    });
    const saved = await tx.order.findUniqueOrThrow({
      where: { id: order.id, userId },
      select: orderSelect,
    });
    return orderResponse(saved, now);
  });
}
