import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../generated/prisma/client.js";
import { previewOrder, placeOrder } from "./checkout.js";
import { trackOrder, cancelOrder } from "./orders.js";

export function orderRoutes(db: PrismaClient) {
  const router = Router();
  const empty = z.strictObject({});
  router.post("/preview", async (req, res) => {
    empty.parse(req.body ?? {});
    res.json(await previewOrder(db, res.locals.session.userId));
  });
  router.post("/place", async (req, res) => {
    const result = await placeOrder(db, res.locals.session.userId, req.body);
    res
      .status(result.status === "EXTRA_CONFIRMATION_REQUIRED" ? 202 : 201)
      .json(result);
  });
  router.get("/:orderId", async (req, res) => {
    res.json(
      await trackOrder(
        db,
        res.locals.session.userId,
        z.uuid().parse(req.params.orderId),
      ),
    );
  });
  router.post("/:orderId/cancel", async (req, res) => {
    empty.parse(req.body ?? {});
    res.json(
      await cancelOrder(
        db,
        res.locals.session.userId,
        z.uuid().parse(req.params.orderId),
      ),
    );
  });
  return router;
}
