import { Router, type Response } from "express";
import { z } from "zod";
import { setTimeout as delay } from "node:timers/promises";
import type { PrismaClient } from "../generated/prisma/client.js";
import { respond, explain } from "./agent.js";
import { beginTurn, resetConversation } from "./session.js";
import { createMcpServer } from "../mcp/tools.js";
import { advanceOrders } from "../commerce/orders.js";
import { tightenCart } from "../commerce/cart.js";
import { localPlan } from "./planner.js";
import {
  ingredientQuestion,
  mergePreferences,
  unverifiedDiet,
} from "./preferences.js";
import { withTools } from "./bridge.js";
import { readContext } from "./suggestions.js";
import { turnInput, type Emit } from "./protocol.js";
import { command } from "./hinglish.js";
import { transcriptionRoutes } from "./transcription.js";

function stream(res: Response): Emit {
  res.set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "X-Accel-Buffering": "no",
    "Cache-Control": "no-store, no-transform",
  });
  res.flushHeaders();
  return (event) => {
    if (!res.destroyed && !res.writableEnded)
      res.write("data: " + JSON.stringify(event) + "\n\n");
  };
}
export function genieRoutes(db: PrismaClient) {
  const router = Router();
  router.use(transcriptionRoutes(db));
  const serverless = process.env.VERCEL === "1";
  const localServer = (res: Response) =>
    serverless ? createMcpServer(db, res.locals.session.userId) : undefined;
  router.get("/state", async (req, res) => {
    const { userId } = res.locals.session;
    if (serverless) await advanceOrders(db, userId);
    const cart = await withTools(
      req,
      () => {},
      (call) => call("view_cart"),
      localServer(res),
    );
    const orders = await db.order.findMany({
      where: { userId },
      select: {
        id: true,
        status: true,
        createdAt: true,
        total: true,
        restaurant: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 10,
    });
    const sharing = await db.cart.findUnique({
      where: { userId },
      select: { groupUntil: true },
    });
    res.json({
      groupUntil:
        sharing?.groupUntil && sharing.groupUntil > new Date()
          ? sharing.groupUntil
          : null,
      cart,
      orders,
      mode: process.env.GEMINI_API_KEY ? "gemini" : "local",
      voiceTranscription: !!process.env.GEMINI_API_KEY,
    });
  });
  router.post("/reset", async (_req, res) => {
    const { tokenHash } = res.locals.session;
    if (!(await resetConversation(db, tokenHash))) {
      res.status(409).json({ error: "Finish the current message first." });
      return;
    }
    res.sendStatus(204);
  });
  router.post("/chat", async (req, res) => {
    const input = turnInput.parse(req.body);
    const session = await beginTurn(db, res.locals.session.tokenHash);
    if (!session) {
      res
        .status(409)
        .json({ error: "One message is already being processed." });
      return;
    }
    const emit = stream(res);
    try {
      if (input.kind === "text") {
        const spoken = command(input.message);
        const explicit = localPlan(spoken);
        if (unverifiedDiet(spoken, explicit)) {
          session.state.unverifiedDiet = true;
          session.state.pending = undefined;
        }
        if (
          !ingredientQuestion(spoken) &&
          ((explicit.diet && explicit.diet !== "nonveg") ||
            explicit.allergens?.length)
        ) {
          session.state.preferences = mergePreferences(
            session.state.preferences,
            explicit,
          );
          session.state.pending = undefined;
          await tightenCart(
            db,
            res.locals.session.userId,
            session.state.preferences,
          );
        }
      }
      if (
        !session.state.orderId &&
        input.kind === "text" &&
        /^(?:track|status|order status|where is|cancel (?:my )?order)\b/.test(
          command(input.message),
        )
      ) {
        session.state.orderId = (
          await db.order.findFirst({
            where: { userId: res.locals.session.userId },
            orderBy: { createdAt: "desc" },
            select: { id: true },
          })
        )?.id;
      }
      const answer = await withTools(
        req,
        emit,
        (call) =>
          respond(input, session.state, call, emit, async (kind) => {
            if (serverless) await advanceOrders(db, res.locals.session.userId);
            return readContext(db, res.locals.session.userId, kind);
          }),
        localServer(res),
      );
      // Flush phrases as soon as they are ready, without a delay per word.
      for (const text of answer.match(/(?:\S+\s*){1,4}/g) ?? []) {
        if (res.destroyed) break;
        emit({ type: "text", text });
      }
    } catch (error) {
      emit({ type: "error", message: explain(error, session.state.hinglish) });
    } finally {
      try {
        await session.finish();
      } catch {
        emit({
          type: "error",
          message:
            "Chat could not be saved. Check your cart before trying again.",
        });
      }
      emit({ type: "done" });
      res.end();
    }
  });
  router.get("/orders/:id/stream", async (req, res) => {
    const orderId = z.uuid().parse(req.params.id);
    const emit = stream(res);
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    try {
      await withTools(
        req,
        () => {},
        async (call) => {
          while (!res.destroyed) {
            const order = await call("track_order", { orderId });
            emit({ type: "order", order });
            if (["CANCELLED", "DELIVERED"].includes(order.status)) break;
            await delay(2000, undefined, { signal: controller.signal });
          }
        },
        localServer(res),
      );
    } catch (error) {
      if (!res.destroyed) emit({ type: "error", message: explain(error) });
    } finally {
      emit({ type: "done" });
      res.end();
    }
  });
  return router;
}
