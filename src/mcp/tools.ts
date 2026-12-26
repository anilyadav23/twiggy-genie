import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { PrismaClient } from "../generated/prisma/client.js";
import { searchRestaurants, getMenu } from "../commerce/catalogue.js";
import { editCart, viewCart } from "../commerce/cart.js";
import { add, change, type Edit, type Filters } from "../commerce/input.js";
import { previewOrder, placeOrder, placement } from "../commerce/checkout.js";
import { trackOrder, cancelOrder } from "../commerce/orders.js";
import { CommerceError } from "../commerce/rules.js";
import * as schema from "./schemas.js";

function filters({
  veg,
  ...args
}: z.output<typeof schema.searchInput>): Filters {
  if (
    (args.minPrice ?? 0) > (args.maxPrice ?? Infinity) ||
    (args.minSpice ?? 0) > (args.maxSpice ?? 5)
  )
    throw new CommerceError(
      400,
      "INVALID_RANGE",
      "Minimum cannot exceed maximum.",
    );
  return {
    ...args,
    veg: veg === undefined ? undefined : veg ? "true" : "false",
  };
}

function cartEdit(input: z.output<typeof schema.cartInput>): Edit {
  const {
    action,
    dishId,
    quantity,
    replacementDishId,
    expectedVersion,
    constraints,
  } = input;
  if (action === "clear" || action === "remove") {
    if (
      quantity !== undefined ||
      replacementDishId ||
      constraints ||
      (action === "clear" && dishId)
    )
      throw new CommerceError(
        400,
        "INVALID_EDIT",
        "Clear accepts only expectedVersion. Remove accepts dishId and expectedVersion.",
      );
    if (action === "clear") return { action, expectedVersion };
    if (!dishId)
      throw new CommerceError(
        400,
        "DISH_REQUIRED",
        "Specify the dish to remove.",
      );
    return { action, dishId, expectedVersion };
  }
  if (!dishId)
    throw new CommerceError(
      400,
      "DISH_REQUIRED",
      "Supply a dishId from get_menu.",
    );
  if ((action === "swap") !== Boolean(replacementDishId))
    throw new CommerceError(
      400,
      "INVALID_SWAP",
      "Only swap requires replacementDishId.",
    );
  const fields = { quantity, expectedVersion, constraints };
  if (action === "add") return { action, ...add.parse({ dishId, ...fields }) };
  return {
    action: "change",
    dishId,
    ...change.parse({ ...fields, replacementDishId }),
  };
}

async function result(run: () => Promise<object>): Promise<CallToolResult> {
  try {
    // Dates must be ISO strings in both the JSON and plain-text representations.
    const text = JSON.stringify(await run());
    return {
      content: [{ type: "text", text }],
      structuredContent: JSON.parse(text),
    };
  } catch (error) {
    let failure;
    if (error instanceof CommerceError)
      failure = {
        code: error.code,
        message: error.message,
        details: error.details,
      };
    else if (error instanceof z.ZodError)
      failure = {
        code: "INVALID_ARGUMENTS",
        issues: error.issues.map(({ path, message }) => ({ path, message })),
      };
    else {
      console.error(
        "MCP commerce operation failed",
        error instanceof Error ? error.name : "Unknown error",
      );
      failure = {
        code: "INTERNAL_ERROR",
        message: "Check the current cart or order before retrying a write.",
      };
    }
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(failure) }],
    };
  }
}

const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: false,
};
const write = {
  readOnlyHint: false,
  destructiveHint: true,
  openWorldHint: false,
};
const empty = z.strictObject({});

// Each stateless request gets its own authenticated identity. No client-supplied user IDs.
export function createMcpServer(db: PrismaClient, userId: string) {
  const server = new McpServer({ name: "twiggy-genie", version: "0.1.0" });
  server.registerTool(
    "search_restaurants",
    {
      description:
        "Search open restaurants in the signed-in user’s city. Each match has an eligible topDish. Prices are INR, spice ranges from 0 to 5, and ETA includes travel. Filters only narrow profile restrictions.",
      inputSchema: schema.searchInput,
      outputSchema: schema.searchOutput,
      annotations: readOnly,
    },
    ({ includeDishes, ...args }) =>
      result(() => searchRestaurants(db, userId, filters(args), includeDishes)),
  );
  server.registerTool(
    "get_menu",
    {
      description:
        "Get matching dishes from one open restaurant, including diet, allergens, price and ETA. Repeat search filters to keep the same restrictions.",
      inputSchema: schema.menuInput,
      outputSchema: schema.menuOutput,
      annotations: readOnly,
    },
    ({ restaurantId, ...args }) =>
      result(() => getMenu(db, userId, restaurantId, filters(args))),
  );
  server.registerTool(
    "add_to_cart",
    {
      description:
        "Edit the active cart. Add increments a dish, set replaces its quantity, swap replaces a dish, remove deletes one line and clear empties the cart. Pass diet, exclusions, total cap and time limit in constraints on add, set or swap. Use expectedVersion to avoid stale writes. Any edit requires a new preview.",
      inputSchema: schema.cartInput,
      outputSchema: schema.cartOutput,
      annotations: write,
    },
    (args) => result(() => editCart(db, userId, cartEdit(args))),
  );
  server.registerTool(
    "view_cart",
    {
      description:
        "View current cart, version, whole-cart total in INR, ETA and any conflicts.",
      inputSchema: empty,
      outputSchema: schema.cartOutput,
      annotations: readOnly,
    },
    () => result(() => viewCart(db, userId)),
  );
  server.registerTool(
    "preview_order",
    {
      description:
        "Create a five-minute quote. Show the items, address, total and ETA to the user and wait for explicit approval before place_order.",
      inputSchema: empty,
      outputSchema: schema.previewOutput,
      annotations: { ...write, destructiveHint: false },
    },
    () => result(() => previewOrder(db, userId)),
  );
  server.registerTool(
    "place_order",
    {
      description:
        "Place a simulated order only after the user approves a displayed preview. Send its confirmationId and confirmed=true. EXTRA_CONFIRMATION_REQUIRED means no order was placed. Ask again with the total, then send the same confirmationId and returned challengeId only after a second approval.",
      inputSchema: placement,
      outputSchema: schema.placementOutput,
      annotations: write,
    },
    (args) => result(() => placeOrder(db, userId, args)),
  );
  server.registerTool(
    "track_order",
    {
      description:
        "Get the signed-in user’s receipt, delivery status, remaining simulated minutes and cancellation eligibility.",
      inputSchema: schema.orderInput,
      outputSchema: schema.receipt,
      annotations: readOnly,
    },
    ({ orderId }) => result(() => trackOrder(db, userId, orderId)),
  );
  server.registerTool(
    "cancel_order",
    {
      description:
        "Cancel the specified order on the user’s request before preparation starts. Repeating cancellation is safe.",
      inputSchema: schema.orderInput,
      outputSchema: schema.receipt,
      annotations: { ...write, idempotentHint: true },
    },
    ({ orderId }) => result(() => cancelOrder(db, userId, orderId)),
  );
  return server;
}
