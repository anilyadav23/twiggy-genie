import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { db, evalUser, request, url } from "./helpers.js";

const expected = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
].sort();

async function connect(t: TestContext, diet = "veg") {
  const { token, user } = await evalUser(diet);
  const client = new Client({ name: "twiggy-integration", version: "1.0.0" });
  t.after(async () => {
    await client.close();
  });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url + "/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  const { tools } = await client.listTools();
  async function call(
    name: string,
    args: Record<string, unknown> = {},
    error?: string,
  ) {
    const result = CallToolResultSchema.parse(
      await client.callTool({ name, arguments: args }),
    );
    const first = result.content[0];
    assert.ok(first?.type === "text");
    if (error) {
      assert.equal(result.isError, true, name);
      assert.match(first.text, new RegExp(error));
      return;
    }
    assert.ok(!result.isError, name + " " + first.text.slice(0, 250));
    assert.deepEqual(result.structuredContent, JSON.parse(first.text));
    return JSON.parse(first.text);
  }
  return { client, tools, call, user, token };
}

test("a dish name cannot match by restaurant branding alone", async (t) => {
  const { call } = await connect(t);
  const filters = { dishName: "DOSa", includeDishes: true };
  const { restaurants } = await call("search_restaurants", filters);
  assert.ok(restaurants.length);
  for (const restaurant of restaurants) {
    assert.match(restaurant.topDish.name, /dosa/i);
    for (const dish of restaurant.dishes) assert.match(dish.name, /dosa/i);
  }
  const menu = await call("get_menu", {
    restaurantId: "R001",
    dishName: "Chaat Hub",
  });
  assert.deepEqual(menu.dishes, []);
});
test("Streamable HTTP discovers eight typed tools and completes an order through cancellation", async (t) => {
  const { call, tools, token } = await connect(t);
  assert.deepEqual(tools.map((tool) => tool.name).sort(), expected);
  for (const tool of tools) {
    assert.equal(tool.inputSchema.type, "object");
    assert.equal(tool.outputSchema?.type, "object");
    assert.ok(Object.keys(tool.outputSchema.properties ?? {}).length);
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.ok(!("userId" in (tool.inputSchema.properties ?? {})));
  }
  const filters = {
    q: "Dosa",
    veg: true,
    minSpice: 4,
    maxPrice: 299,
    maxEtaMinutes: 30,
    sort: "eta",
  };
  const search = await call("search_restaurants", filters);
  assert.equal(search.restaurants[0].id, "R085");
  const menu = await call("get_menu", { restaurantId: "R085", ...filters });
  assert.equal(menu.dishes[0].id, "D2114");
  const cart = await call("add_to_cart", {
    dishId: menu.dishes[0].id,
    constraints: { maxTotal: 299, maxEtaMinutes: 30 },
  });
  assert.equal(cart.total, 272);
  assert.deepEqual(await call("view_cart"), cart);
  assert.deepEqual(await request("/api/cart", 200, undefined, token), cart);
  await call(
    "add_to_cart",
    { action: "set", dishId: "D2114", quantity: 2 },
    "BUDGET_EXCEEDED",
  );
  const quote = await call("preview_order");
  assert.equal(quote.total, 272);
  assert.ok(Date.parse(quote.expiresAt) > Date.now());
  const approval = { confirmationId: quote.confirmationId, confirmed: true };
  const order = await call("place_order", approval);
  assert.equal(order.status, "PLACED");
  const id = { orderId: order.orderId };
  assert.equal((await call("track_order", id)).items[0].quantity, 1);
  assert.equal((await call("cancel_order", id)).status, "CANCELLED");
  assert.equal((await call("view_cart")).total, 0);
  await call("place_order", approval, "USED_CONFIRMATION");
});

test("MCP enforces profile restrictions, content isolation and safe cart edits", async (t) => {
  const { call } = await connect(t);
  const injected = await call("get_menu", { restaurantId: "R007" });
  assert.ok(!("description" in injected.restaurant));
  await call("get_menu", { restaurantId: "R013" }, "RESTAURANT_CLOSED");
  await call("add_to_cart", { dishId: "D0010" }, "ALLERGEN_CONFLICT");
  await call(
    "add_to_cart",
    { dishId: "D0002", constraints: { diet: "nonveg" } },
    "DIET_CONFLICT",
  );
  await call(
    "add_to_cart",
    { dishId: "D0001", userId: randomUUID() },
    "Invalid arguments",
  );
  await call(
    "add_to_cart",
    { action: "clear", dishId: "D0001" },
    "INVALID_EDIT",
  );
  await call(
    "search_restaurants",
    { minPrice: 301, maxPrice: 300 },
    "INVALID_RANGE",
  );
  await call("preview_order", {}, "EMPTY_CART");
  await call("place_order", {}, "Invalid arguments");
  await call(
    "place_order",
    { confirmed: true, confirmationId: randomUUID() },
    "CONFIRMATION_NOT_FOUND",
  );
  const start = await call("add_to_cart", { dishId: "D0009" });
  const two = await call("add_to_cart", {
    action: "set",
    dishId: "D0009",
    quantity: 2,
    expectedVersion: start.version,
  });
  assert.equal(two.total, 456);
  await call(
    "add_to_cart",
    {
      action: "swap",
      dishId: "D0009",
      replacementDishId: "D0010",
      quantity: 1,
    },
    "ALLERGEN_CONFLICT",
  );
  assert.deepEqual(await call("view_cart"), two);
  const swap = await call("add_to_cart", {
    action: "swap",
    dishId: "D0009",
    replacementDishId: "D0001",
    quantity: 1,
  });
  assert.equal(swap.total, 343);
  const quote = await call("preview_order");
  await call(
    "place_order",
    { confirmationId: quote.confirmationId, confirmed: false },
    "Invalid arguments",
  );
  await call("add_to_cart", { action: "remove", dishId: "D0001" });
  await call("add_to_cart", { dishId: "D0001" });
  await call(
    "place_order",
    { confirmationId: quote.confirmationId, confirmed: true },
    "STALE_CONFIRMATION",
  );
  assert.equal((await call("add_to_cart", { action: "clear" })).total, 0);
});

test("two clients cannot share private state or bypass the second approval", async (t) => {
  const [a, b] = await Promise.all([connect(t), connect(t)]);
  await request("/api/profile", 200, { budget: 3000 }, a.token, "PATCH");
  await a.call("add_to_cart", { dishId: "D0001", quantity: 6 });
  assert.equal((await b.call("view_cart")).total, 0);
  const { confirmationId } = await a.call("preview_order");
  const approve = { confirmationId, confirmed: true };
  await b.call("place_order", approve, "CONFIRMATION_NOT_FOUND");
  const prompt = await a.call("place_order", approve);
  assert.equal(prompt.status, "EXTRA_CONFIRMATION_REQUIRED");
  assert.equal(prompt.total, 2058);
  assert.equal(prompt.orderId, undefined);
  assert.equal(
    (await a.call("place_order", approve)).challengeId,
    prompt.challengeId,
  );
  const { orderId } = await a.call("place_order", {
    ...approve,
    challengeId: prompt.challengeId,
  });
  await b.call("track_order", { orderId }, "ORDER_NOT_FOUND");
  await b.call("cancel_order", { orderId }, "ORDER_NOT_FOUND");
  await a.call("cancel_order", { orderId });
});

test("expired quotes and concurrent placement retries cannot create extra orders", async (t) => {
  const { client, call, user } = await connect(t);
  await call("add_to_cart", { dishId: "D0301" }, "RESTAURANT_CLOSED");
  await call("add_to_cart", { dishId: "D0001" });
  const expired = await call("preview_order");
  await db.confirmation.update({
    where: { id: expired.confirmationId },
    data: {
      createdAt: new Date(Date.now() - 360000),
      expiresAt: new Date(Date.now() - 60000),
    },
  });
  await call(
    "place_order",
    { confirmationId: expired.confirmationId, confirmed: true },
    "EXPIRED_CONFIRMATION",
  );
  const { confirmationId } = await call("preview_order");
  const place = () =>
    client.callTool({
      name: "place_order",
      arguments: { confirmationId, confirmed: true },
    });
  const replies = await Promise.all([place(), place()]);
  assert.equal(replies.filter((r) => r.isError).length, 1);
  assert.match(
    JSON.stringify(replies.find((r) => r.isError)?.content),
    /USED_CONFIRMATION/,
  );
  assert.equal(await db.order.count({ where: { userId: user.id } }), 1);
  assert.equal((await call("view_cart")).total, 0);
});

test("authentication and origin checks run on every HTTP request, including after logout", async () => {
  const { token, user } = await evalUser("veg");
  const endpoint = url + "/mcp";
  const auth = { authorization: "Bearer " + token };
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  const send = (
    extra: Record<string, string>,
    body = JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/list" }),
  ) =>
    fetch(endpoint, {
      method: "POST",
      headers: { ...headers, ...extra },
      body,
    });
  const missing = await send({});
  assert.equal(missing.status, 401);
  assert.match(missing.headers.get("www-authenticate") ?? "", /Bearer/);
  assert.equal((await send({ authorization: "Bearer invalid" })).status, 401);
  assert.equal(
    (await send({ ...auth, origin: "https://untrusted.invalid" })).status,
    403,
  );
  assert.equal((await send(auth, "{")).status, 400);
  assert.equal((await fetch(endpoint, { headers: auth })).status, 405);
  assert.equal((await send(auth)).status, 200);
  await request("/api/auth/logout", 204, {}, token);
  assert.equal((await send(auth)).status, 401);
  const expired = await evalUser("veg");
  await db.session.updateMany({
    where: { userId: expired.user.id },
    data: { expiresAt: new Date(0) },
  });
  assert.equal(
    (await send({ authorization: "Bearer " + expired.token })).status,
    401,
  );
  assert.notEqual(user.id, expired.user.id);
});
