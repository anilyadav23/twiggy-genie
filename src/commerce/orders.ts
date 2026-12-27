import type {
  Order,
  OrderStatus,
  Prisma,
  PrismaClient,
} from "../generated/prisma/client.js";
import { CommerceError } from "./rules.js";

export const orderSelect = {
  id: true,
  restaurantId: true,
  restaurant: { select: { name: true } },
  city: true,
  address: true,
  total: true,
  etaMinutes: true,
  status: true,
  createdAt: true,
  items: {
    select: { dishId: true, name: true, unitPrice: true, quantity: true },
    orderBy: { dishId: "asc" },
  },
} as const satisfies Prisma.OrderSelect;

type Receipt = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;
type Progress = Pick<Order, "status" | "createdAt" | "etaMinutes">;
const stages: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];
const minuteMs = 2000;
const canCancel = (status: OrderStatus) =>
  status === "PLACED" || status === "ACCEPTED";

// A persistent start time lets a restarted process catch up without per-order timers.
export function statusAt(order: Progress, now: Date): OrderStatus {
  if (order.status === "CANCELLED" || order.status === "DELIVERED")
    return order.status;
  const fraction =
    (now.getTime() - order.createdAt.getTime()) / (order.etaMinutes * minuteMs);
  const step =
    fraction >= 1
      ? 4
      : fraction >= 0.75
        ? 3
        : fraction >= 0.25
          ? 2
          : fraction >= 0.1
            ? 1
            : 0;
  return stages[Math.max(step, stages.indexOf(order.status))]!;
}

export function orderResponse(order: Receipt, now: Date) {
  const { id, ...receipt } = order;
  const remaining =
    order.etaMinutes * minuteMs - (now.getTime() - order.createdAt.getTime());
  return {
    orderId: id,
    ...receipt,
    canCancel: canCancel(order.status),
    remainingMinutes:
      order.status === "CANCELLED" || order.status === "DELIVERED"
        ? 0
        : Math.min(
            order.etaMinutes,
            Math.max(0, Math.ceil(remaining / minuteMs)),
          ),
  };
}

export async function advanceOrders(db: PrismaClient, userId?: string) {
  const active = await db.order.findMany({
    where: {
      userId,
      status: { in: ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"] },
    },
    select: { id: true, createdAt: true, etaMinutes: true, status: true },
  });
  const now = new Date();
  for (const order of active) {
    const status = statusAt(order, now);
    if (status !== order.status) {
      // Never overwrite a cancellation or a newer status from another worker.
      await db.order.updateMany({
        where: { id: order.id, status: order.status },
        data: { status },
      });
    }
  }
}

export function startSimulator(db: PrismaClient) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  async function tick() {
    try {
      await advanceOrders(db);
    } catch (error) {
      console.error(
        "Order simulator failed",
        error instanceof Error ? error.name : "Unknown error",
      );
    }
    if (!stopped) timer = setTimeout(tick, 1000).unref();
  }
  void tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

async function refresh(
  db: PrismaClient,
  userId: string,
  orderId: string,
  cancel: boolean,
) {
  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Order"
      WHERE id=${orderId}::uuid AND "userId"=${userId}::uuid FOR UPDATE`;
    if (!locked.length)
      throw new CommerceError(404, "ORDER_NOT_FOUND", "Order not found.");
    const where = { id: orderId, userId };
    const order = await tx.order.findUniqueOrThrow({
      where,
      select: orderSelect,
    });
    const now = new Date();
    const current = statusAt(order, now);
    const status = cancel && canCancel(current) ? "CANCELLED" : current;
    if (status !== order.status)
      await tx.order.update({ where, data: { status } });
    return orderResponse({ ...order, status }, now);
  });
}
export function trackOrder(db: PrismaClient, userId: string, orderId: string) {
  return refresh(db, userId, orderId, false);
}
export async function cancelOrder(
  db: PrismaClient,
  userId: string,
  orderId: string,
) {
  const order = await refresh(db, userId, orderId, true);
  if (order.status !== "CANCELLED")
    throw new CommerceError(
      409,
      "CANCELLATION_CLOSED",
      "Cancellation closes when preparation begins.",
      { status: order.status },
    );
  return order;
}
