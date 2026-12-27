import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { db, evalUser, request, url } from "./helpers.js";
import { planTurn, retryChannel } from "../src/genie/planner.js";
import { meter } from "../eval/usage.js";
import type { Event, Turn, Cart } from "../src/genie/protocol.js";
import { postgresStore } from "../src/rate-store.js";

// New scenarios independent of the supplied benchmark and its grader.
delete process.env.GEMINI_API_KEY;

async function customer(
  diet = "nonveg",
  allergens: string[] = [],
  budget = 1200,
) {
  const { token } = await evalUser(diet);
  await request("/api/profile", 200, { allergens, budget }, token, "PATCH");
  const cart = async (): Promise<Cart> =>
    request("/api/cart", 200, undefined, token);
  async function chat(input: Turn | string) {
    const res = await fetch(url + "/api/genie/chat", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(
        typeof input === "string" ? { kind: "text", message: input } : input,
      ),
    });
    assert.equal(res.status, 200);
    const events: Event[] = (await res.text())
      .trim()
      .split("\n\n")
      .map((line) => JSON.parse(line.slice(6)));
    assert.equal(events.at(-1)?.type, "done");
    const tools = events.flatMap((e) =>
      e.type === "tool" && e.state === "running" ? [e.name] : [],
    );
    assert.ok(
      !tools.includes("place_order") && !events.some((e) => e.type === "order"),
    );
    return {
      events,
      tools,
      approval: events.find((e) => e.type === "approval")?.approval,
      offers: events.find((e) => e.type === "offers")?.offers,
      error: events.find((e) => e.type === "error")?.message,
      text: events.map((e) => (e.type === "text" ? e.text : "")).join(""),
    };
  }
  return {
    token,
    chat,
    cart,
    add: (dishId: string, quantity = 1) =>
      request("/api/cart/items", 200, { dishId, quantity }, token),
    reset: () => request("/api/genie/reset", 204, {}, token),
  };
}

for (const [statement, diet] of [
  ["I'm vegetarian", "veg"],
  ["Main shakahari hoon", "veg"],
  ["I don't eat meat", "veg"],
  ["No non-veg please", "veg"],
  ["मुझे शाकाहारी खाना चाहिए", "veg"],
  ["Only Jain food please", "jain"],
  ["मुझे जैन खाना चाहिए", "jain"],
  ["I am eggetarian", "eggetarian"],
] as const)
  test(
    "retains diet across a clear and another meal · " + statement,
    async () => {
      const u = await customer();
      await u.chat(statement);
      await u.chat("clear cart");
      const pick = await u.chat("Order idli");
      assert.ok(pick.approval, pick.error ?? pick.text);
      assert.equal((await u.cart()).rules.diet, diet);
      if (diet === "jain") assert.ok(pick.approval.items[0]!.dish.jainFriendly);
      await u.chat("clear cart");
      const blocked = await u.chat("Order butter chicken");
      assert.ok(!blocked.approval && !blocked.tools.includes("add_to_cart"));
      assert.equal((await u.cart()).total, 0);
    },
  );

for (const [statement, expected] of [
  ["No peanuts", ["peanut"]],
  ["Bina moong phali ke", ["peanut"]],
  ["मूंगफली नहीं", ["peanut"]],
  ["I can't have milk", ["dairy"]],
  ["I cannot eat gluten", ["gluten"]],
  ["I'm allergic to cashews and eggs", ["tree_nut", "egg"]],
  ["Exclude prawns", ["shellfish"]],
  ["Avoid soya", ["soy"]],
  ["Doodh aur anda nahi", ["dairy", "egg"]],
  ["Nut free please", ["tree_nut", "peanut"]],
  ["Stay away from almonds", ["tree_nut"]],
  ["Peanut allergy", ["peanut"]],
  ["Leave out wheat and soy", ["gluten", "soy"]],
  [
    "I have allergies to lactose, egg and shrimp",
    ["dairy", "egg", "shellfish"],
  ],
  ["Don't include groundnuts", ["peanut"]],
  ["Gluten-free and dairy-free", ["gluten", "dairy"]],
] as const)
  test("persists exclusions into the next cart · " + statement, async () => {
    const u = await customer();
    await u.chat(statement);
    await u.chat("Cart khaali karo");
    const result = await u.chat("Order idli");
    assert.ok(result.approval, result.error ?? result.text);
    assert.deepEqual(
      [...(await u.cart()).rules.allergens].sort(),
      [...expected].sort(),
    );
    const profile = await request("/api/profile", 200, undefined, u.token);
    assert.deepEqual(profile.allergens, []);
  });

test("reported failure · chat-only vegetarian and peanut limits survive the original sequence", async () => {
  const u = await customer();
  const first = await u.chat(
    "Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian",
  );
  assert.ok(first.approval && first.approval.total < 300);
  assert.match((await u.chat("make it two")).error ?? "", /budget/i);
  await u.chat("Clear cart");
  await u.chat("Show me spicy paneer");
  const selected = await u.chat("the first one");
  assert.ok(selected.approval);
  const swap = await u.chat("swap the paneer for something less spicy");
  const item = swap.approval?.items[0]?.dish;
  assert.ok(
    item && item.spiceLevel < selected.approval.items[0]!.dish.spiceLevel,
  );
  assert.match(item.name, /paneer/i);
  assert.equal(item.vegType, "veg");
  const { rules } = await u.cart();
  assert.deepEqual(rules.allergens, ["peanut"]);
  assert.equal(rules.diet, "veg");
  assert.equal(rules.maxTotal, 1200);
  assert.equal(rules.maxEtaMinutes, null);
});
test("removing the last line preserves chat restrictions", async () => {
  const u = await customer();
  await u.chat("order idli without peanuts");
  await u.chat("remove idli");
  assert.equal((await u.cart()).items.length, 0);
  await u.chat("order dosa");
  assert.deepEqual((await u.cart()).rules.allergens, ["peanut"]);
});
test("New chat clears only conversational limits, leaving the profile intact", async () => {
  const u = await customer("veg", ["soy"]);
  await u.chat("I'm Jain, avoid dairy");
  await u.chat("clear cart");
  await u.reset();
  await u.chat("order idli");
  const c = await u.cart();
  assert.equal(c.rules.diet, "veg");
  assert.deepEqual(c.rules.allergens, ["soy"]);
});
test("an earlier Jain request cannot be weakened by a later vegetarian search", async () => {
  const u = await customer();
  await u.chat("I'm Jain");
  const list = await u.chat("Show me vegetarian dishes");
  assert.ok(
    list.offers?.length && list.offers.every((o) => o.dish.jainFriendly),
  );
});
test("a protected group cart retains restrictions when the host starts a new chat", async () => {
  const u = await customer();
  await u.add("D0001");
  await u.chat("I am vegetarian");
  const c = await u.cart();
  const { invite } = await request(
    "/api/group/start",
    201,
    { version: c.version },
    u.token,
  );
  await u.reset();
  const view = await request("/api/group/view", 200, { invite });
  assert.ok(
    !view.menu.some(
      (d: { id: string; available: boolean }) =>
        d.id === "D0002" && d.available,
    ),
  );
  assert.equal((await u.cart()).rules.diet, "veg");
});
test("new exclusions revoke pending approvals and prevent checkout of an existing conflict", async () => {
  const u = await customer();
  await u.add("D0010");
  const original = await u.chat({ kind: "preview" });
  const quote = await request("/api/orders/preview", 200, {}, u.token);
  await u.chat("I'm allergic to peanuts");
  const cart = await u.cart();
  assert.equal(cart.valid, false);
  assert.ok(cart.issues.some((i) => i.code === "ALLERGEN_CONFLICT"));
  assert.ok(!(await u.chat("preview")).approval);
  assert.ok(
    !(
      await u.chat({
        kind: "text",
        message: "yes",
        nonce: original.approval!.nonce,
      })
    ).approval,
  );
  await request(
    "/api/orders/place",
    [409, 422],
    { confirmed: true, confirmationId: quote.confirmationId },
    u.token,
  );
});
test("new dietary restrictions can be satisfied by removing a conflicting dish", async () => {
  const u = await customer();
  await u.add("D0002");
  await u.add("D0001");
  await u.chat("I am vegetarian");
  assert.ok(!(await u.cart()).valid);
  const result = await u.chat("remove chicken");
  assert.equal(result.approval?.items[0]?.dish.id, "D0001");
  assert.equal((await u.cart()).valid, true);
});
test("Genie does not approve an externally refilled cart that violates chat preferences", async () => {
  const u = await customer();
  await u.chat("No peanuts");
  await u.chat("clear cart");
  await u.add("D0010");
  assert.ok(!(await u.chat({ kind: "preview" })).approval);
  await u.chat("yes");
});
test("allergy declarations accumulate over multiple clarifications", async () => {
  const u = await customer();
  await u.chat("No dairy");
  await u.chat("Also avoid soy");
  await u.chat("without peanuts");
  await u.chat("clear cart");
  await u.chat("order idli");
  assert.deepEqual((await u.cart()).rules.allergens.sort(), [
    "dairy",
    "peanut",
    "soy",
  ]);
});
test("asking about ingredients does not create a personal allergy", async () => {
  const u = await customer();
  await u.chat("order idli");
  await u.chat("Does it contain peanuts?");
  await u.chat("clear cart");
  await u.chat("order dosa");
  assert.deepEqual((await u.cart()).rules.allergens, []);
});
test("an unavailable search and alternative suggestions preserve the session diet", async () => {
  const u = await customer();
  await u.chat("I am vegetarian");
  await u.chat("clear cart");
  await u.chat("show me pizza under 400");
  const alt = await u.chat("show alternatives");
  assert.ok(
    alt.offers?.length &&
      alt.offers.every((o) => o.dish.vegType === "veg" && o.dish.price < 400),
  );
});

for (const [seed, prompt, family, direction] of [
  ["D1815", "make it milder", /kadai paneer/i, -1],
  ["D1815", "isko kam spicy kar do", /paneer/i, -1],
  ["D1816", "make it spicier", /kadai paneer/i, 1],
  [
    "D1804",
    "replace the paneer with something less spicy",
    /paneer butter masala/i,
    -1,
  ],
  ["D0001", "swap the dosa for something more spicy", /mysore masala dosa/i, 1],
  ["D0002", "make it less spicy", /chettinad chicken/i, -1],
  ["D0005", "swap for something milder", /idli/i, -1],
  ["D0010", "make it milder", /lemon rice/i, -1],
] as const)
  test(
    "relative swaps retain dish family and dietary type · " +
      seed +
      " · " +
      prompt,
    async () => {
      const u = await customer();
      await u.add(seed);
      const before = (await u.cart()).items[0]!.dish;
      const result = await u.chat(prompt);
      assert.ok(result.approval, result.error ?? result.text);
      const after = result.approval.items[0]!.dish;
      assert.match(after.name, family);
      assert.equal(after.vegType, before.vegType);
      assert.ok(!before.jainFriendly || after.jainFriendly);
      assert.equal(Math.sign(after.spiceLevel - before.spiceLevel), direction);
      assert.equal(after.restaurantId, before.restaurantId);
    },
  );
test("no same-family option asks once, then understands an explicit substitute", async () => {
  const u = await customer();
  await u.add("D1802");
  const before = await u.cart();
  const question = await u.chat("make it milder");
  assert.equal(question.text.split("?").length, 2, question.text);
  assert.equal((await u.cart()).version, before.version);
  const answer = await u.chat("dal makhani");
  assert.match(
    answer.approval?.items[0]?.dish.name ?? "",
    /dal makhani/i,
    answer.text,
  );
});
test("an ambiguous swap waits for the cart line and preserves the other dish", async () => {
  const u = await customer();
  await u.add("D0001");
  await u.add("D0005");
  const before = await u.cart();
  const question = await u.chat("swap for something less spicy");
  assert.match(question.text, /which dish/i);
  assert.equal((await u.cart()).version, before.version);
  const answer = await u.chat("second one");
  assert.ok(answer.approval, answer.text);
  const items = answer.approval.items;
  assert.ok(items.some((i) => i.dish.id === before.items[0]!.dish.id));
  assert.ok(
    items.some(
      (i) =>
        i.dish.id !== before.items[0]!.dish.id &&
        i.dish.spiceLevel < before.items[1]!.dish.spiceLevel,
    ),
  );
});
test("a family swap accounts for the full number of servings and total cap", async () => {
  const u = await customer("veg", [], 550);
  await u.add("D1815", 2);
  const changed = await u.chat("make it milder");
  assert.ok(changed.approval, changed.text);
  assert.equal(changed.approval.items[0]!.quantity, 2);
  assert.match(changed.approval.items[0]!.dish.name, /paneer/i);
  assert.ok(changed.approval.total <= 550);
});
test("a named substitute still obeys the chat diet", async () => {
  const u = await customer();
  await u.add("D0001");
  await u.chat("I'm vegetarian");
  const before = await u.cart();
  const change = await u.chat("swap the dosa for chicken");
  assert.ok(!change.approval);
  assert.equal((await u.cart()).version, before.version);
});
test("an explicit cross-family swap only changes the requested line", async () => {
  const u = await customer("veg");
  await u.add("D0001");
  await u.add("D0006");
  const result = await u.chat("replace the dosa with idli");
  assert.ok(result.approval, result.text);
  assert.ok(result.approval.items.some((i) => i.dish.id === "D0006"));
  assert.ok(result.approval.items.some((i) => /idli/i.test(i.dish.name)));
  assert.ok(!result.approval.items.some((i) => i.dish.id === "D0001"));
});
test("a direct denial after a failed replacement never selects its mentioned dish", async () => {
  const u = await customer();
  await u.add("D1802");
  await u.chat("make it milder");
  const change = await u.chat("don't add dal makhani");
  assert.ok(!change.approval);
  assert.equal((await u.cart()).items[0]!.dish.id, "D1802");
});
for (const message of [
  "yes, only if it arrives in ten minutes",
  "yes, but wait",
  "haan agar total 300 se kam hai",
  "yes, do not order",
  "place it?",
  "ker do mat",
  "yes or no",
  "yes, unless it contains nuts",
])
  test(
    "mixed or conditional speech consumes the approval without placing · " +
      message,
    async () => {
      const u = await customer();
      await u.add("D0001");
      const quote = await u.chat({ kind: "preview" });
      const nonce = quote.approval!.nonce;
      const response = await u.chat({ kind: "text", message, nonce });
      assert.ok(!response.tools.includes("place_order"));
      await u.chat({ kind: "text", message: "yes", nonce });
      assert.equal((await u.cart()).total, 343);
    },
  );
for (const message of ["order dosa or idli", "mujhe dosa ya idli chahiye"])
  test(
    "asks before choosing between two requested dishes · " + message,
    async () => {
      const u = await customer();
      const reply = await u.chat(message);
      assert.equal(reply.text.split("?").length, 2);
      assert.ok(!reply.tools.includes("add_to_cart"));
      assert.equal((await u.cart()).items.length, 0);
    },
  );
test("spoken correction uses the last explicit serving count", async () => {
  const u = await customer();
  await u.add("D0001");
  const result = await u.chat("make it two, sorry, three");
  assert.equal(result.approval?.items[0]?.quantity, 3);
});
test("a successful edit streams its result before the checkout preview starts", async () => {
  const u = await customer();
  const { events } = await u.chat("order dosa");
  const first = events.findIndex((e) => e.type === "text" && e.text.trim());
  const preview = events.findIndex(
    (e) =>
      e.type === "tool" && e.name === "preview_order" && e.state === "running",
  );
  assert.ok(first >= 0 && first < preview);
});
const modelReply = (args: Record<string, unknown>) => async () =>
  Response.json({
    steps: [{ type: "function_call", name: "plan_meal", arguments: args }],
  });
test("a model cannot drop explicit exclusions, delivery limits or a direct meal request", async () => {
  const { plan, mode } = await planTurn(
    "Order something spicy under ₹300 in 30 minutes, no peanuts, I'm vegetarian",
    [],
    "mock",
    modelReply({
      intent: "browse",
      diet: "nonveg",
      maxTotal: 650,
      maxEtaMinutes: 60,
    }),
  );
  assert.equal(mode, "gemini");
  assert.equal(plan.intent, "add");
  assert.equal(plan.maxTotal, 299);
  assert.equal(plan.maxEtaMinutes, 30);
  assert.equal(plan.diet, "veg");
  assert.deepEqual(plan.allergens, ["peanut"]);
});
test("a model cannot pick a cart line, quantity or new dish for an ambiguous spice edit", async () => {
  const { plan, mode } = await planTurn(
    "make it milder",
    ["Dosa", "Idli"],
    "mock",
    modelReply({
      intent: "swap",
      target: "dosa",
      dish: "chicken",
      quantity: 3,
    }),
  );
  assert.equal(mode, "gemini");
  assert.equal(plan.intent, "swap");
  assert.equal(plan.target, undefined);
  assert.equal(plan.dish, undefined);
  assert.equal(plan.quantity, undefined);
});
test("simultaneous production limiters share one counter with independent route scopes", async () => {
  const scope = randomUUID(),
    key = randomUUID();
  const a = postgresStore(db, scope),
    b = postgresStore(db, scope),
    other = postgresStore(db, randomUUID());
  try {
    const hits = await Promise.all(
      [a, b, b, a, a, b].map((s) => s.increment(key)),
    );
    assert.deepEqual(hits.map((r) => r.totalHits).sort(), [1, 2, 3, 4, 5, 6]);
    assert.equal(new Set(hits.map((r) => r.resetTime?.getTime())).size, 1);
    assert.equal((await other.increment(key)).totalHits, 1);
    await a.decrement(key);
    assert.equal((await b.increment(key)).totalHits, 6);
    await a.resetKey(key);
    assert.equal((await b.increment(key)).totalHits, 1);
  } finally {
    await a.resetKey(key);
    await other.resetKey(key);
  }
});

test("unsupported allergy pauses chat checkout even after a new meal", async () => {
  const u = await customer();
  await u.add("D0001");
  const p = await u.chat({ kind: "preview" });
  const warning = await u.chat("I am allergic to sesame");
  assert.match(warning.text, /paused/);
  await u.chat({ kind: "text", message: "yes", nonce: p.approval!.nonce });
  assert.ok(!(await u.chat({ kind: "preview" })).approval);
  await u.chat("clear cart");
  assert.ok(!(await u.chat("order idli")).approval);
  assert.equal((await u.cart()).total, 0);
  await u.reset();
  assert.ok((await u.chat("order idli")).approval);
});
test("an ingredient question about an existing cart is not a vegetarian declaration", async () => {
  const u = await customer();
  await u.add("D0002");
  await u.chat("Is it vegetarian?");
  assert.equal((await u.cart()).rules.diet, "nonveg");
  assert.equal((await u.cart()).valid, true);
});
test("a temporary provider failure retries only the plan and reports the extra HTTP request", async () => {
  const usage = meter();
  retryChannel.subscribe(usage.retry);
  const requests: RequestInit[] = [];
  try {
    const result = await planTurn(
      "order idli",
      [],
      "mock",
      async (_url, options) => {
        requests.push(options!);
        return requests.length === 1
          ? new Response(null, { status: 503 })
          : modelReply({ intent: "add", dish: "idli" })();
      },
    );
    assert.equal(result.mode, "gemini");
    assert.equal(requests.length, 2);
    assert.equal(requests[0]!.signal, requests[1]!.signal);
    assert.equal(usage.read().providerRetries, 1);
  } finally {
    retryChannel.unsubscribe(usage.retry);
  }
});
for (const status of [429, 401, 503])
  test(
    "no immediate retry on quota, authentication or Retry-After · " + status,
    async () => {
      let calls = 0;
      const result = await planTurn(
        "Order a dosa without peanuts",
        [],
        "mock",
        async () => {
          calls++;
          return new Response(null, {
            status,
            headers: status === 503 ? { "retry-after": "60" } : {},
          });
        },
      );
      assert.equal(calls, 1);
      assert.equal(result.mode, "fallback");
      assert.deepEqual(result.plan.allergens, ["peanut"]);
    },
  );
test("repeated unavailability falls back once with vegetarian rules intact", async () => {
  let calls = 0;
  const result = await planTurn(
    "I'm vegetarian, no peanuts",
    [],
    "mock",
    async () => {
      calls++;
      return new Response(null, { status: 503 });
    },
  );
  assert.equal(calls, 3);
  assert.equal(result.mode, "fallback");
  assert.equal(result.plan.diet, "veg");
  assert.deepEqual(result.plan.allergens, ["peanut"]);
});
