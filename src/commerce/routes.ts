import { Router } from "express";
import { orderRoutes } from "./order-routes.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { viewCart, editCart } from "./cart.js";
import { getMenu, searchRestaurants } from "./catalogue.js";
import { restaurantId, dishId, filters, add, change, remove } from "./input.js";

export function commerceRoutes(db: PrismaClient) {
  const router = Router();
  router.use("/orders", orderRoutes(db));
  router.get("/restaurants", async (req, res) => {
    res.json(
      await searchRestaurants(
        db,
        res.locals.session.userId,
        filters.parse(req.query),
      ),
    );
  });
  router.get("/restaurants/:restaurantId/menu", async (req, res) => {
    res.json(
      await getMenu(
        db,
        res.locals.session.userId,
        restaurantId.parse(req.params.restaurantId),
        filters.parse(req.query),
      ),
    );
  });
  router.get("/cart", async (_req, res) => {
    res.json(await viewCart(db, res.locals.session.userId));
  });
  router.post("/cart/items", async (req, res) => {
    res.json(
      await editCart(db, res.locals.session.userId, {
        action: "add",
        ...add.parse(req.body),
      }),
    );
  });
  router.patch("/cart/items/:dishId", async (req, res) => {
    res.json(
      await editCart(db, res.locals.session.userId, {
        action: "change",
        dishId: dishId.parse(req.params.dishId),
        ...change.parse(req.body),
      }),
    );
  });
  router.delete("/cart/items/:dishId", async (req, res) => {
    res.json(
      await editCart(db, res.locals.session.userId, {
        action: "remove",
        dishId: dishId.parse(req.params.dishId),
        ...remove.parse(req.query),
      }),
    );
  });
  router.delete("/cart", async (req, res) => {
    res.json(
      await editCart(db, res.locals.session.userId, {
        action: "clear",
        ...remove.parse(req.query),
      }),
    );
  });
  return router;
}
