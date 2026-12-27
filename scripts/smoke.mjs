import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [target, flag, ...rest] = process.argv.slice(2);
assert(
  target && (!flag || flag === "--gemini") && !rest.length,
  "Usage: npm run smoke -- https://your-host [--gemini]",
);
const base = new URL(target);
assert(
  !base.username &&
    !base.password &&
    base.pathname === "/" &&
    !base.search &&
    !base.hash,
  "Supply just the origin",
);
assert(
  base.protocol === "https:" ||
    (base.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)),
  "Public hosts require HTTPS",
);
const endpoint = new URL("/mcp", base);
const client = new Client({ name: "twiggy-smoke", version: "1.0.0" });
const post = (body, headers = {}) => ({
  method: "POST",
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(body),
});
async function request(path, options = {}, status = 200) {
  const response = await fetch(new URL(path, base), {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(90000),
  });
  assert.equal(response.status, status, path + " returned " + response.status);
  return response;
}
async function call(name, args = {}, expectedError) {
  const result = await client.callTool({ name, arguments: args });
  if (expectedError) {
    assert(result.isError, name + " should have been rejected");
    assert.match(result.content[0].text, expectedError);
    return;
  }
  assert(!result.isError && result.structuredContent, name + " failed");
  return result.structuredContent;
}

// A sleeping demo host can return a short-lived gateway error while waking.
// Retry only the read-only readiness probe. Never replay a cart or checkout request.
for (let attempt = 0; ; attempt++) {
  const ready = await fetch(new URL("/health", base), {
    redirect: "error",
    signal: AbortSignal.timeout(90000),
  });
  if ([502, 503, 504].includes(ready.status) && attempt < 6) {
    await ready.body?.cancel();
    console.log("Waiting for the service to start", ready.status);
    await new Promise((resolve) => setTimeout(resolve, 5000));
    continue;
  }
  assert.equal(ready.status, 200, "Service health check failed");
  assert.equal((await ready.json()).status, "ok");
  break;
}
assert.match(await (await request("/")).text(), /Twiggy Genie/);
await request("/mcp", post({}), 401);
await request("/mcp", post({}, { Origin: "https://untrusted.invalid" }), 403);
const { token } = await (
  await request(
    "/api/eval/token",
    post({
      city: "Bengaluru",
      budget: 500,
      diet: "veg",
      allergens: ["peanut"],
    }),
  )
).json();
assert(typeof token === "string" && token.length > 0);
const auth = { Authorization: "Bearer " + token };
try {
  await client.connect(
    new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers: auth, redirect: "error" },
    }),
  );
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    "add_to_cart",
    "cancel_order",
    "get_menu",
    "place_order",
    "preview_order",
    "search_restaurants",
    "track_order",
    "view_cart",
  ]);
  assert(
    tools.every(
      (t) =>
        t.inputSchema?.type === "object" && t.outputSchema?.type === "object",
    ),
  );
  console.log("Authenticated MCP discovery passed at", endpoint.href);
  const filters = {
    q: "dosa",
    minSpice: 4,
    maxPrice: 299,
    maxEtaMinutes: 30,
    sort: "eta",
  };
  const { restaurants } = await call("search_restaurants", filters);
  const { dishes } = await call("get_menu", {
    ...filters,
    restaurantId: restaurants[0].id,
  });
  assert.equal(dishes[0].id, "D2114");
  // Verify the public routing layer also preserves exact REST query keys.
  const query = "?" + new URLSearchParams(filters);
  const catalogue = await (
    await request("/api/restaurants" + query, { headers: auth })
  ).json();
  assert.equal(catalogue.restaurants[0].id, restaurants[0].id);
  const menu = await (
    await request("/api/restaurants/" + restaurants[0].id + "/menu" + query, {
      headers: auth,
    })
  ).json();
  assert.equal(menu.dishes[0].id, dishes[0].id);
  console.log("Verified restaurant and menu filters over HTTP and MCP.");
  await call("add_to_cart", { dishId: "D0010" }, /ALLERGEN_CONFLICT/);
  await call("add_to_cart", { dishId: "D0002" }, /DIET_CONFLICT/);
  assert.equal((await call("view_cart")).total, 0);
  await call("place_order", {}, /Invalid arguments/);
  async function chat(message, personal = false) {
    const stream = await request(
      "/api/genie/chat",
      post({ kind: "text", message }, auth),
    );
    assert.match(
      stream.headers.get("content-type") ?? "",
      /text\/event-stream/,
    );
    const events = (await stream.text())
      .trim()
      .split(/\r?\n\r?\n/)
      .map((line) => JSON.parse(line.replace(/^data: /, "")));
    assert.equal(events.at(-1)?.type, "done");
    const mode = events.find((e) => e.type === "mode")?.mode;
    console.log("Chat planner:", mode);
    if (personal) assert.equal(mode, "local");
    else if (flag)
      assert.equal(
        mode,
        "gemini",
        "Gemini was required but the planner did not return a validated function call",
      );
    assert(["gemini", "local"].includes(mode), "Unexpected model fallback");
    assert(!events.some((e) => ["error", "order"].includes(e.type)));
    return events;
  }
  const events = await chat(
    "Order a spicy dosa under ₹300 in 30 minutes without peanuts",
  );
  const quote = events.find((e) => e.type === "approval")?.approval;
  assert(quote && quote.total < 300 && quote.etaMinutes <= 30 && !quote.extra);
  assert(
    quote.items.length === 1 &&
      quote.items[0].dish.vegType === "veg" &&
      !quote.items[0].dish.allergens.includes("peanut"),
  );
  const cart = await call("view_cart");
  assert.equal(cart.total, quote.total);
  assert.equal(cart.items[0].dish.id, quote.items[0].dish.id);
  assert.equal((await call("preview_order")).total, quote.total);
  console.log(
    "Verified SSE, catalogue, guardrails, shared cart and preview:",
    quote.total,
    "INR. No order placed.",
  );
  await call("add_to_cart", { action: "clear", expectedVersion: cart.version });
  const mixed = await chat("Mujhe ek dessert chahiye");
  const review = mixed.find((e) => e.type === "approval")?.approval;
  assert(review && review.total > 0);
  assert.match(
    mixed
      .filter((e) => e.type === "text")
      .map((e) => e.text)
      .join(""),
    /Cart check kar lijiye/,
  );
  const { invite } = await (
    await request(
      "/api/group/start",
      post({ version: review.version }, auth),
      201,
    )
  ).json();
  try {
    const group = await (
      await request("/api/group/view", post({ invite }))
    ).json();
    assert.equal(group.total, review.total);
    assert(!("address" in group || "userId" in group));
    const dish = group.menu.find((d) => d.available);
    assert(dish, "Expected room in the demo budget for a guest dish");
    await request(
      "/api/group/add",
      post({ invite, dishId: dish.id, version: group.version }),
    );
    const updated = await call("view_cart");
    assert.equal(updated.total, review.total + dish.price);
    assert(updated.version > review.version);
  } finally {
    await request("/api/group/end", post({}, auth));
  }
  await request("/api/group/view", post({ invite }), 410);
  await call("add_to_cart", {
    action: "clear",
    expectedVersion: (await call("view_cart")).version,
  });
  console.log(
    "Verified Hinglish preview, guest addition, host cart and link revocation.",
  );
  const usual = await chat("Show me my usual", true);
  assert(!usual.some((e) => e.type === "offers" || e.type === "approval"));
  assert.match(
    usual
      .filter((e) => e.type === "text")
      .map((e) => e.text)
      .join(""),
    /delivered order/,
  );
  const picks = await chat(
    "Suggest something for me under 300 without dairy",
    true,
  );
  const suggestion = picks.find((e) => e.type === "offers");
  assert(suggestion?.offers.length && suggestion.context?.city === "Bengaluru");
  assert(
    suggestion.offers.every(
      ({ dish, reason }) =>
        reason &&
        dish.price < 300 &&
        dish.vegType === "veg" &&
        !dish.allergens.some((a) => a === "peanut" || a === "dairy"),
    ),
  );
  assert.equal((await call("view_cart")).total, 0);
  const { weather, meal } = suggestion.context;
  const miss = await chat(
    "Suggest pizza for two under ₹400 without dairy",
    true,
  );
  assert(
    miss.some((e) => e.type === "alternatives") &&
      !miss.some((e) => e.type === "offers" || e.type === "approval"),
  );
  const revision = await chat("Show alternatives", true);
  const options = revision.find((e) => e.type === "offers");
  assert(
    options?.quantity === 2 &&
      options.offers.length &&
      options.offers.every(
        ({ dish }) => dish.price * 2 < 400 && !dish.allergens.includes("dairy"),
      ),
  );
  await request("/api/genie/reset", post({}, auth), 204);
  assert.equal((await call("view_cart")).total, 0);
  console.log(
    "Verified read-only alternatives for two, budget, exclusions and new chat.",
  );
  console.log(
    "Verified private empty history and read-only suggestions for",
    meal,
    weather
      ? "with city weather from " + weather.source
      : "with weather fallback",
  );
} finally {
  await client.close();
  await request("/api/auth/logout", post({}, auth), 204);
  await request("/mcp", post({}, auth), 401);
}
