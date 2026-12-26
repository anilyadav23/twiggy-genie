import { z } from "zod";
import type * as schema from "../mcp/schemas.js";
export type Cart = z.infer<typeof schema.cartOutput>;
export type Dish = Cart["items"][number]["dish"];
export type Order = z.infer<typeof schema.receipt>;
export type Offer = { dish: Dish; restaurant: string; reason?: string };
export type Weather = {
  source: "Open-Meteo" | "MET Norway";
  temperature: number;
  rainy: boolean;
};
export type SuggestionContext = {
  city: string;
  meal: string;
  weather: Weather | null;
};
export type Approval = {
  version: number;
  nonce: string;
  total: number;
  extra: boolean;
  restaurant: string;
  address: string;
  expiresAt: string;
  items: Cart["items"];
  etaMinutes: number | null;
};
export const turnInput = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("text"),
    message: z.string().trim().min(1).max(800),
    nonce: z.uuid().optional(),
  }),
  z.strictObject({
    kind: z.literal("choose"),
    dishId: z.string().regex(/^D\d{4}$/),
  }),
  z.strictObject({
    kind: z.literal("edit"),
    dishId: z.string().regex(/^D\d{4}$/),
    quantity: z.int().min(0).max(99),
    version: z.int().nonnegative(),
  }),
  z.strictObject({ kind: z.literal("cancel"), orderId: z.uuid() }),
  z.strictObject({ kind: z.literal("track"), orderId: z.uuid() }),
  z.strictObject({ kind: z.literal("preview") }),
]);
export type Turn = z.infer<typeof turnInput>;
export type ToolEvent = {
  type: "tool";
  name: string;
  index: number;
  state: "running" | "done" | "error";
  summary: string;
};
export type Event =
  | ToolEvent
  | { type: "text"; text: string }
  | { type: "mode"; mode: string }
  | { type: "cart"; cart: Cart }
  | {
      type: "offers";
      offers: Offer[];
      context?: SuggestionContext;
      quantity?: number;
    }
  | { type: "alternatives"; prompt: string }
  | { type: "approval"; approval: Approval }
  | { type: "order"; order: Order }
  | { type: "done" }
  | { type: "error"; message: string };
export type Emit = (event: Event) => void;
