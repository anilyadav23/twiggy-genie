import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { sharedLimit } from "../rate-store.js";
import { z } from "zod";
import type { PrismaClient } from "../generated/prisma/client.js";
import { Allergen, Diet } from "../generated/prisma/enums.js";
import { authenticate } from "../auth.js";
import {
  lockAccount,
  readCart,
  summarizeCart,
  editLockedCart,
} from "./cart.js";
import { getMenu } from "./catalogue.js";
import { CommerceError, dishIssue } from "./rules.js";
import { dishId } from "./input.js";

const digest = (code: string) =>
  createHash("sha256").update(code).digest("hex");
const closed = () =>
  new CommerceError(
    410,
    "GROUP_CLOSED",
    "This group link has expired or been closed.",
  );
const version = z.int().nonnegative();
const access = z.strictObject({
  invite: z.string().regex(/^[\w-]{43}$/),
  diet: z.enum(Diet).default("nonveg"),
  allergens: z.array(z.enum(Allergen)).max(7).default([]),
});
const contribution = access.extend({ dishId, version });

export function hostRoutes(db: PrismaClient) {
  const router = Router();
  router.post("/start", async (req, res) => {
    const { version: expected } = z.strictObject({ version }).parse(req.body);
    const { userId, expiresAt } = res.locals.session;
    const invite = randomBytes(32).toString("base64url");
    const groupUntil = new Date(
      Math.min(Date.now() + 3600_000, expiresAt.getTime()),
    );
    await db.$transaction(async (tx) => {
      await lockAccount(tx, userId);
      const { state, profile } = await readCart(tx, userId);
      if (state.version !== expected)
        throw new CommerceError(
          409,
          "STALE_CART",
          "Refresh the cart and try again.",
        );
      if (!state.items.length || !summarizeCart(profile, state).valid)
        throw new CommerceError(
          409,
          "INVALID_CART",
          "Start with a valid dish in your cart.",
        );
      await tx.cart.update({
        where: { userId },
        data: { groupHash: digest(invite), groupUntil },
      });
    });
    res.status(201).json({ invite, groupUntil });
  });
  router.post("/end", async (_req, res) => {
    const { userId } = res.locals.session;
    await db.$transaction(async (tx) => {
      await lockAccount(tx, userId);
      await tx.cart.update({
        where: { userId },
        data: { groupHash: null, groupUntil: null },
      });
    });
    res.json({ groupUntil: null });
  });
  return router;
}

export function guestRoutes(db: PrismaClient) {
  const router = Router();
  const limiter = rateLimit({
    ...sharedLimit(db, "group"),
    windowMs: 60_000,
    limit: 120,
    legacyHeaders: false,
    standardHeaders: "draft-8",
    message: { error: "Too many requests. Please wait a minute." },
  });
  // Invitees can only view a restricted snapshot or add one serving. No host session is issued.
  router.post(["/view", "/add"], limiter, async (req, res) => {
    const addition =
      req.path.toLowerCase().replace(/\/$/, "") === "/add"
        ? contribution.parse(req.body)
        : null;
    const input = addition ?? access.parse(req.body);
    const groupHash = digest(input.invite);
    const session = req.get("authorization")
      ? await authenticate(db, req.get("authorization"))
      : null;
    if (req.get("authorization") && !session)
      throw new CommerceError(
        401,
        "INVALID_SESSION",
        "Your session has expired.",
      );
    const result = await db.$transaction(async (tx) => {
      const ref = await tx.cart.findUnique({
        where: { groupHash },
        select: { userId: true },
      });
      if (!ref) throw closed();
      const { userId } = ref;
      // Recheck after acquiring the same lock as link rotation, cart changes and checkout.
      await lockAccount(tx, userId);
      const active = await tx.cart.findUnique({
        where: { userId },
        select: { groupHash: true, groupUntil: true },
      });
      if (
        active?.groupHash !== groupHash ||
        !active.groupUntil ||
        active.groupUntil <= new Date()
      )
        throw closed();
      const { state, profile } = await readCart(tx, userId);
      const cart = summarizeCart(profile, state);
      if (!cart.restaurant || !cart.valid) throw closed();
      const { dishes } = await getMenu(tx, userId, cart.restaurant.id, {
        sort: "rating",
        diet: input.diet,
        excludeAllergens: input.allergens,
      });
      const guest = session
        ? await tx.user.findUnique({
            where: { id: session.userId },
            select: { diet: true, allergens: true },
          })
        : null;
      const choices = dishes.filter((d) => !guest || !dishIssue(d, guest));
      if (addition) {
        if (addition.version !== cart.version)
          throw new CommerceError(
            409,
            "STALE_CART",
            "The cart changed. Check the latest total before adding.",
          );
        if (!choices.some((d) => d.id === addition.dishId))
          throw new CommerceError(
            422,
            "UNAVAILABLE",
            "This dish isn't available for this group.",
          );
        try {
          const updated = await editLockedCart(tx, userId, {
            action: "add",
            dishId: addition.dishId,
            quantity: 1,
            expectedVersion: addition.version,
          });
          return { total: updated.total, version: updated.version };
        } catch (err) {
          // Commerce errors can include the host's private dietary rules.
          if (err instanceof CommerceError)
            throw new CommerceError(
              422,
              "NOT_ALLOWED",
              "This addition exceeds the group limits.",
            );
          throw err;
        }
      }
      return {
        restaurant: cart.restaurant.name,
        cuisine: cart.restaurant.cuisine,
        groupUntil: active.groupUntil,
        version: cart.version,
        total: cart.total,
        items: cart.items.map((i) => ({
          name: i.dish.name,
          quantity: i.quantity,
          lineTotal: i.lineTotal,
        })),
        menu: choices.map(
          ({
            id,
            name,
            price,
            vegType,
            jainFriendly,
            spiceLevel,
            allergens,
          }) => ({
            id,
            name,
            price,
            vegType,
            jainFriendly,
            spiceLevel,
            allergens,
            available:
              price + cart.total <= cart.rules.maxTotal &&
              (cart.items.find((i) => i.dish.id === id)?.quantity ?? 0) < 99,
          }),
        ),
      };
    });
    res.json(result);
  });
  return router;
}
