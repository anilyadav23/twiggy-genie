import assert from "node:assert/strict";
import { test } from "node:test";
import { db, request, url, evalUser } from "./helpers.js";
import { localPlan, planTurn } from "../src/genie/planner.js";
import { command } from "../src/genie/hinglish.js";
import { resolveOffer } from "../src/genie/dialogue.js";
import { spokenReply } from "../web/voice.js";
import type { Event, Turn } from "../src/genie/protocol.js";
delete process.env.GEMINI_API_KEY;
async function chat(token: string, turn: Turn | string) {
  const res = await fetch(url + "/api/genie/chat", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "content-type": "application/json",
    },
    body: JSON.stringify(
      typeof turn === "string" ? { kind: "text", message: turn } : turn,
    ),
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /event-stream/);
  const raw = await res.text();
  assert.ok(
    !raw.includes(token) &&
      !raw.includes("confirmationId") &&
      !raw.includes("challengeId"),
  );
  const events: Event[] = raw
    .trim()
    .split("\n\n")
    .map((line) => JSON.parse(line.slice(6)));
  assert.equal(events.at(-1)?.type, "done");
  return {
    events,
    approval: events.find((e) => e.type === "approval")?.approval,
    order: events.find((e) => e.type === "order")?.order,
    offers: events.find((e) => e.type === "offers")?.offers,
    text: events
      .filter((e) => e.type === "text")
      .map((e) => e.text)
      .join(""),
    error: events.find((e) => e.type === "error")?.message,
    tools: events.flatMap((e) =>
      e.type === "tool" && e.state === "running" ? [e.name] : [],
    ),
  };
}
test("Hindi dictation and Roman Hinglish extract the same cap, exclusions, spice and ETA", () => {
  for (const text of [
    "Mujhe 300 rupaye se kam mein kuch teekha veg chahiye 30 minute mein bina moongfali",
    "मुझे तीन सौ रुपये से कम में कुछ तीखा वेज चाहिए ३० मिनट में बिना मूंगफली",
  ]) {
    const p = localPlan(text);
    assert.equal(p.intent, "add");
    assert.equal(p.maxTotal, 299);
    assert.equal(p.diet, "veg");
    assert.equal(p.maxEtaMinutes, 30);
    assert.equal(p.minSpice, 4);
    assert.deepEqual(p.allergens, ["peanut"]);
  }
  assert.equal(localPlan("mujhe do masala dosa chahiye").quantity, 2);
  assert.equal(localPlan("kam teekha paneer dikhao").maxSpice, 2);
  assert.equal(localPlan("paneer hata do").intent, "remove");
  assert.equal(localPlan("dosa nikaal do").intent, "remove");
  assert.equal(localPlan("paneer ki jagah dosa").dish, "dosa");
  assert.equal(localPlan("isko kam teekha kar do").intent, "swap");
  assert.deepEqual(
    localPlan("dosa chahiye doodh aur moongfali nahi").allergens?.sort(),
    ["dairy", "peanut"],
  );
  assert.equal(command("order mat karo"), "no");
  assert.equal(command("Mera order preview dikhao."), "preview");
});
test("short English and Hindi replies require a complete affirmative phrase", () => {
  for (const phrase of [
    "ha",
    "Ha!",
    "haa",
    "हाँ",
    "हां जी",
    "हा",
    "haanji",
    "ji haan",
    "yes",
    "Yes, please.",
    "yeah",
    "yep",
    "OK",
    "okay",
    "sure",
    "bilkul",
    "thik hai",
    "ठीक है",
    "ker do",
    "kar do",
    "kardo",
    "krdo",
    "कर दो",
    "कर दीजिए",
    "haan, ker do please",
  ]) {
    assert.equal(command(phrase), "yes", phrase);
  }
  for (const phrase of [
    "Yes, place it.",
    "place order",
    "Haan, place kar do.",
    "हाँ, ऑर्डर प्लेस कर दो।",
    "confirm kar do",
    "order ker do",
    "Yes please place the order!",
  ]) {
    assert.equal(command(phrase), "confirm", phrase);
  }
  for (const phrase of [
    "ha?",
    "haan?",
    "yes?",
    "हाँ?",
    "haan lekin ruko",
    "ker do?",
    "kar 2",
    "no",
    "don't place it",
    "ha ha",
    "okay but wait",
    "kar do agar 200 se kam hai",
    "mat kar do",
    "do",
    "yes, cancel it",
    "do kar do",
    "haan nahi",
    "ha, par pehle total batao",
  ]) {
    assert.ok(!["yes", "confirm"].includes(command(phrase)), phrase);
  }
});
test("short replies follow choices and previews without skipping a step", async () => {
  const { token, user } = await evalUser("veg");
  const empty = await chat(token, "ker do");
  assert.deepEqual(empty.tools, []);
  assert.match(empty.text, /review/i);
  const options = await chat(token, "Masala dosa dikhao");
  assert.ok(options.offers && options.offers.length > 1);
  const which = await chat(token, "ha");
  assert.match(which.text, /Kaunsa/);
  assert.deepEqual(which.tools, []);
  assert.deepEqual(which.offers, options.offers);
  const preview = await chat(token, "pehla wala");
  assert.ok(preview.approval);
  const ask = {
    kind: "text" as const,
    message: "ker do",
    nonce: preview.approval.nonce,
  };
  const order = await chat(token, ask);
  assert.equal(order.order?.total, preview.approval.total);
  assert.equal((await chat(token, ask)).order, undefined);
  assert.equal(await db.order.count({ where: { userId: user.id } }), 1);
});
test("agreeing to a single suggestion adds it for review, then ha confirms once", async () => {
  const { token, user } = await evalUser("veg");
  const options = await chat(
    token,
    "Show me spicy dosa under 300 rupees in 20 minutes",
  );
  assert.equal(options.offers?.length, 1, options.text);
  const selected = await chat(token, "kar do");
  assert.ok(selected.approval);
  assert.equal(selected.approval.items[0]?.dish.id, options.offers[0]?.dish.id);
  assert.equal(await db.order.count({ where: { userId: user.id } }), 0);
  const placed = await chat(token, {
    kind: "text",
    message: "ha",
    nonce: selected.approval.nonce,
  });
  assert.ok(placed.order);
  assert.equal(await db.order.count({ where: { userId: user.id } }), 1);
});
test("Hinglish choice, quantity, refusal and separate Hindi approval use the normal checkout gate", async () => {
  const { token, user } = await evalUser("veg");
  await request("/api/profile", 200, { budget: 1200 }, token, "PATCH");
  const suggestions = await chat(token, "Masala dosa dikhao");
  assert.ok(suggestions.offers?.length);
  assert.match(suggestions.text, /mila|mile/);
  const cart = await chat(token, "pehla wala");
  assert.ok(cart.approval);
  const reply = {
    id: "test",
    question: "pehla wala",
    text: cart.text,
    tools: [],
    approval: { ...cart.approval, address: "private street" },
  };
  assert.ok(spokenReply(reply).includes(cart.approval.total + " rupees"));
  assert.doesNotMatch(spokenReply(reply), /private street/);
  assert.equal(
    spokenReply(reply, true),
    "The cart changed. Please review it again.",
  );
  const changed = await chat(token, "isko do kar do");
  assert.equal(changed.approval?.items[0]?.quantity, 2);
  const no = await chat(token, {
    kind: "text",
    message: "abhi nahi",
    nonce: changed.approval!.nonce,
  });
  assert.equal(no.order, undefined);
  assert.equal(await db.order.count({ where: { userId: user.id } }), 0);
  const review = await chat(token, "cart review karo");
  const confirmed = await chat(token, {
    kind: "text",
    message: "हाँ",
    nonce: review.approval!.nonce,
  });
  assert.ok(confirmed.order);
  assert.match(confirmed.text, /ho gaya/);
});
test("Hinglish reads totals, ETA and confirmation state without private address or stale prompts", async () => {
  const { token } = await evalUser("veg");
  const result = await chat(
    token,
    "Ek teekha veg dosa order karo, 300 rupaye ke andar, bina moongfali ke.",
  );
  assert.ok(result.approval);
  const approval = { ...result.approval, address: "private street" };
  const reply = {
    id: "preview",
    question: "",
    text: result.text,
    tools: [],
    approval,
  };
  const native = spokenReply(reply, false, "hindi");
  const roman = spokenReply(reply, false, "roman");
  assert.ok(native.includes(approval.total + " रुपये"));
  assert.ok(native.includes(approval.etaMinutes + " मिनट में"));
  assert.match(native, /क्या मैं ऑर्डर प्लेस कर दूँ/);
  assert.ok(roman.includes(approval.total + " rupay"));
  assert.ok(roman.includes(approval.etaMinutes + " minutes mein"));
  assert.match(roman, /Kya main order place kar doon/);
  const item = approval.items[0]!;
  for (const reading of ["hindi", "roman"] as const) {
    const spoken = spokenReply(reply, false, reading);
    assert.ok(spoken.includes(item.quantity + " " + item.dish.name));
    assert.ok(spoken.includes(approval.restaurant));
    assert.doesNotMatch(spoken, /private street/);
    const stale = spokenReply(reply, true, reading);
    assert.doesNotMatch(stale, /private street|place|प्लेस|\d/);
    const large = spokenReply(
      {
        ...reply,
        approval: { ...approval, total: 2500, extra: true, etaMinutes: null },
      },
      false,
      reading,
    );
    assert.match(large, /2500/);
    assert.match(large, /dobara|दोबारा/);
    assert.doesNotMatch(large, /null|minutes|मिनट/);
    const offers = spokenReply(
      {
        ...reply,
        approval: undefined,
        offers: [{ dish: item.dish, restaurant: approval.restaurant }],
        quantity: 2,
      },
      false,
      reading,
    );
    assert.ok(offers.includes(String(item.dish.price * 2)));
    assert.match(offers, /Add|ऐड/);
    assert.doesNotMatch(offers, /place kar doon/);
  }
});
test("chat streams the brief, rechecks budget and requires a fresh approval after edits", async () => {
  const { token, user } = await evalUser("veg");
  const initial = await chat(
    token,
    "order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian",
  );
  assert.ok(initial.approval, initial.error ?? initial.text);
  assert.ok(initial.approval.total < 300);
  assert.ok(initial.approval.etaMinutes! <= 30);
  assert.ok(initial.approval.items[0]!.dish.spiceLevel >= 4);
  assert.equal(initial.approval.items[0]!.dish.vegType, "veg");
  assert.ok(!initial.approval.items[0]!.dish.allergens.includes("peanut"));
  assert.deepEqual(
    [...new Set(initial.tools)],
    ["view_cart", "search_restaurants", "add_to_cart", "preview_order"],
  );
  assert.ok(initial.events.filter((e) => e.type === "text").length > 1);
  const rejected = await chat(token, "make it two");
  assert.match(rejected.error ?? "", /budget/);
  const old = {
    kind: "text" as const,
    message: "yes",
    nonce: initial.approval.nonce,
  };
  assert.equal((await chat(token, old)).order, undefined);
  assert.equal(await db.order.count({ where: { userId: user.id } }), 0);
  const review = await chat(token, { kind: "preview" });
  const approved = { ...old, nonce: review.approval!.nonce };
  const placed = await chat(token, approved);
  assert.ok(placed.order);
  assert.equal((await chat(token, approved)).order, undefined);
  assert.equal(await db.order.count({ where: { userId: user.id } }), 1);
  const tracked = await chat(token, {
    kind: "track",
    orderId: placed.order.orderId,
  });
  assert.equal(tracked.order?.orderId, placed.order.orderId);
  assert.deepEqual([...new Set(tracked.tools)], ["track_order"]);
  assert.equal(tracked.order?.restaurant.name, initial.approval.restaurant);
  assert.equal(
    (await chat(token, { kind: "cancel", orderId: placed.order.orderId })).order
      ?.status,
    "CANCELLED",
  );
});
test("follow-up questions compare displayed offers and select the same dish without premature checkout", async () => {
  const { token } = await evalUser("veg");
  assert.match((await chat(token, "hello")).text, /like to eat/i);
  const list = await chat(token, "Masala dosa dikhao");
  assert.ok(list.offers && list.offers.length > 1);
  const cheapest = [...list.offers].sort(
    (a, b) => a.dish.price - b.dish.price,
  )[0]!;
  const price = await chat(token, "Which one is cheaper?");
  assert.deepEqual(price.tools, []);
  assert.ok(price.text.includes(cheapest.dish.name), price.text);
  assert.ok(price.text.includes("₹" + cheapest.dish.price));
  const follow = await chat(token, "How spicy is it?");
  assert.ok(follow.text.includes("Spice " + cheapest.dish.spiceLevel + "/5"));
  assert.equal(follow.approval, undefined);
  const add = await chat(token, "Add that one");
  assert.equal(
    add.approval?.items[0]?.dish.id,
    cheapest.dish.id,
    add.error ?? add.text,
  );
  const total = await chat(token, "How much is it?");
  assert.ok(total.approval && total.approval.nonce !== add.approval!.nonce);
  assert.ok(total.text.includes("₹" + cheapest.dish.price));
  const allergens = await chat(token, "Does it contain peanuts?");
  assert.match(allergens.text, /Allergens/);
  assert.ok(
    allergens.approval && allergens.approval.nonce !== total.approval.nonce,
  );
  assert.deepEqual(allergens.tools, ["view_cart", "preview_order"]);
  const expired = await chat(token, {
    kind: "text",
    message: "yes",
    nonce: add.approval!.nonce,
  });
  assert.deepEqual(expired.tools, []);
  assert.equal(expired.order, undefined);
});
test("Hinglish pronouns and ordinal questions keep the conversation in the same session", async () => {
  const { token } = await evalUser("veg");
  const other = await evalUser("veg");
  const list = await chat(token, "Masala dosa dikhao");
  assert.ok(list.offers?.[1]);
  const details = await chat(token, "Dusra wala kitne ka hai?");
  assert.ok(details.text.includes(list.offers[1].restaurant));
  assert.equal((await chat(other.token, "ha")).approval, undefined);
  const added = await chat(token, "haan");
  assert.equal(added.approval?.items[0]?.dish.id, list.offers[1].dish.id);
  assert.equal(added.order, undefined);
});
test("search refinements remember food, servings and constraints across turns", async () => {
  const { token } = await evalUser("nonveg");
  await request("/api/profile", 200, { budget: 1200 }, token, "PATCH");
  const original = await chat(token, "Show me veg dosa without dairy");
  assert.ok(original.offers?.length);
  const cap = await chat(token, "Under eight hundred rupees");
  assert.ok(cap.offers?.length, cap.error ?? cap.text);
  const two = await chat(token, "Make it two");
  const timing = await chat(token, "Within forty minutes");
  for (const turn of [two, timing]) {
    assert.ok(turn.offers?.length, turn.error ?? turn.text);
    assert.equal(turn.events.find((e) => e.type === "offers")?.quantity, 2);
    assert.ok(!turn.tools.includes("add_to_cart"));
    for (const { dish } of turn.offers) {
      assert.match(dish.name, /dosa/i);
      assert.ok(
        dish.price * 2 < 800 &&
          !dish.allergens.includes("dairy") &&
          dish.vegType === "veg",
      );
      if (turn === timing) assert.ok(dish.etaMinutes <= 40);
    }
  }
  const mild = await chat(token, "Actually, less spicy");
  assert.ok(!mild.tools.includes("add_to_cart"));
  assert.ok(mild.tools.includes("search_restaurants"), mild.text);
  for (const { dish } of mild.offers ?? [])
    assert.ok(dish.spiceLevel <= 2 && /dosa/i.test(dish.name));
});
test("a clarification can resolve a cart edit by position", async () => {
  const { token } = await evalUser("veg");
  await request("/api/profile", 200, { budget: 3000 }, token, "PATCH");
  for (const dishId of ["D0001", "D0003"])
    await request("/api/cart/items", 200, { dishId }, token);
  const before = await request("/api/cart", 200, undefined, token);
  const question = await chat(token, "make it two");
  assert.match(question.text, /Which dish/);
  assert.ok(question.text.includes(before.items[1].dish.name));
  const edit = await chat(token, "the second one");
  assert.equal(
    edit.approval?.items.find((i) => i.dish.id === before.items[1].dish.id)
      ?.quantity,
    2,
    edit.error ?? edit.text,
  );
  assert.equal(
    edit.approval?.items.find((i) => i.dish.id === before.items[0].dish.id)
      ?.quantity,
    1,
  );
});
test("a clarification keeps prior dietary limits when the food arrives several turns later", async () => {
  const { token } = await evalUser("nonveg");
  const start = await chat(token, "I'm vegetarian");
  assert.match(start.text, /dish or cuisine/);
  const next = await chat(token, "no dairy");
  assert.match(next.text, /dish or cuisine/);
  const list = await chat(token, "order dosa");
  assert.ok(list.offers?.length, list.text);
  assert.ok(!list.tools.includes("add_to_cart"));
  const selected = await chat(token, "go with the first one");
  assert.ok(selected.approval, selected.text);
  const cart = await request("/api/cart", 200, undefined, token);
  assert.equal(cart.rules.diet, "veg");
  assert.ok(cart.rules.allergens.includes("dairy"));
});
test("a model can interpret an indirect comparison, but only the displayed prices determine the answer", async () => {
  const { token } = await evalUser("veg");
  const list = await chat(token, "Masala dosa dikhao");
  assert.ok(list.offers && list.offers.length > 1);
  const context = {
    dish: "masala dosa",
    quantity: 1,
    question: "choose" as const,
  };
  const message = "which one is easiest on my wallet?";
  const result = await planTurn(
    message,
    [],
    "fixture",
    async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      assert.deepEqual(JSON.parse(body.input), {
        message,
        cartNames: [],
        context,
      });
      return Response.json({
        steps: [
          {
            type: "function_call",
            name: "plan_meal",
            arguments: { intent: "add", compareBy: "cheapest" },
          },
        ],
      });
    },
    context,
  );
  assert.equal(result.mode, "gemini");
  assert.notEqual(result.plan.intent, "add");
  const suggestions = {
    plan: localPlan("masala dosa"),
    offers: list.offers,
    version: 0,
  };
  const answer = resolveOffer(message, suggestions, false, result.plan);
  assert.ok(answer?.kind === "answer");
  assert.ok(
    answer.text.includes(
      "₹" + Math.min(...list.offers.map((o) => o.dish.price)),
    ),
  );
  assert.equal(
    resolveOffer("which one is cheapest without dairy?", suggestions, false),
    undefined,
  );
  assert.equal(
    resolveOffer("cheapest one", suggestions, false, { compareBy: "cheapest" })
      ?.kind,
    "answer",
  );
});
test("asking for more shows new options without dropping constraints", async () => {
  const { token } = await evalUser("nonveg");
  const first = await chat(token, "Show veg dishes without dairy under 400");
  const second = await chat(token, "Kuch aur dikhao");
  const third = await chat(token, "What else do you have?");
  const seen = new Set();
  for (const turn of [first, second, third]) {
    assert.ok(turn.offers?.length, turn.text);
    assert.ok(!turn.tools.includes("add_to_cart"));
    for (const { dish } of turn.offers) {
      assert.ok(!seen.has(dish.id));
      seen.add(dish.id);
      assert.ok(
        dish.vegType === "veg" &&
          !dish.allergens.includes("dairy") &&
          dish.price < 400,
      );
    }
  }
});
test("spoken numbers and Hindi spellings preserve the ordering constraints", () => {
  const p = localPlan(
    "Ek spicy veg dosa order karo under three hundred rupees bina moong phali ke",
  );
  assert.equal(p.maxTotal, 299);
  assert.ok(p.allergens?.includes("peanut"));
  assert.equal(localPlan("under thirty minutes").maxEtaMinutes, 29);
  assert.equal(
    localPlan("under three hundred and twenty-five rupees").maxTotal,
    324,
  );
  assert.equal(
    localPlan("under three hundred rupees and within thirty minutes")
      .maxEtaMinutes,
    30,
  );
  assert.equal(localPlan("is ko kam spicy kar do").intent, "swap");
});
test("local planner handles allergen lists and formatted rupee amounts", () => {
  const plan = localPlan(
    "order dosa without milk, eggs or peanuts under ₹1,200",
  );
  assert.deepEqual(plan.allergens?.sort(), ["dairy", "egg", "peanut"]);
  assert.equal(plan.dish, "dosa");
  assert.equal(plan.maxTotal, 1199);
  assert.deepEqual(localPlan("no nuts").allergens?.sort(), [
    "peanut",
    "tree_nut",
  ]);
});
test("Genie supports one clarifying question, choosing, swapping and removal", async () => {
  const { token } = await evalUser("veg");
  await request("/api/profile", 200, { budget: 1000 }, token, "PATCH");
  const ambiguous = await chat(token, "something nice");
  assert.equal(ambiguous.text.match(/\?/g)?.length, 1);
  assert.match((await chat(token, "make it two")).text, /Which dish/);
  const choices = await chat(token, "Show me spicy paneer");
  assert.equal(choices.events.find((e) => e.type === "offers")?.quantity, 2);
  const offer = choices.offers![0]!;
  const added = await chat(token, { kind: "choose", dishId: offer.dish.id });
  assert.equal(added.approval?.items[0]?.dish.id, offer.dish.id);
  const two = await chat(token, "make it two");
  assert.equal(two.approval?.items[0]?.quantity, 2);
  const swap = await chat(token, "swap the paneer for something less spicy");
  assert.ok(swap.approval, swap.error ?? swap.text);
  assert.ok(swap.approval.items[0]!.dish.spiceLevel < offer.dish.spiceLevel);
  assert.equal(swap.approval.items[0]!.quantity, 2);
  await chat(token, "clear my cart");
  assert.equal((await request("/api/cart", 200, undefined, token)).total, 0);
});
test("spoken checkout phrases require the current preview and cannot be replayed", async () => {
  const { token, user } = await evalUser("veg");
  const phrase = "Yes, place it.";
  const missing = await chat(token, phrase);
  assert.match(missing.text, /preview/);
  assert.deepEqual(missing.tools, []);
  const initial = await chat(token, "order a spicy veg dosa under 300 rupees");
  assert.ok(initial.approval, initial.error ?? initial.text);
  const approve = (message: string, nonce?: string) =>
    chat(token, { kind: "text", message, nonce });
  const missingNonce = await approve(phrase);
  assert.deepEqual(missingNonce.tools, []);
  const preview = async () =>
    (await chat(token, { kind: "preview" })).approval!;
  await preview();
  const old = await approve(phrase, initial.approval.nonce);
  assert.deepEqual(old.tools, []);
  for (const question of [
    "Yes, place it?",
    "yes, place it only if it's cheaper",
    "Yes, place it. Wait!",
    "Haan, place kar do?",
    "ha?",
    "ker do, only if it arrives in 5 minutes",
    "haan nahi",
    "Ok, wait.",
    "haan lekin ruko",
  ]) {
    const ambiguous = await approve(question, (await preview()).nonce);
    assert.deepEqual(ambiguous.tools, [], question);
    assert.equal(ambiguous.order, undefined);
  }
  assert.equal(await db.order.count({ where: { userId: user.id } }), 0);
  const fresh = await preview();
  const placed = await approve(phrase, fresh.nonce);
  assert.ok(placed.order);
  assert.equal(placed.order.total, fresh.total);
  const receipt = {
    id: "receipt",
    question: phrase,
    text: placed.text,
    tools: [],
    order: placed.order,
  };
  assert.match(spokenReply(receipt, false, "roman"), /order place ho gaya/);
  assert.match(spokenReply(receipt, false, "hindi"), /ऑर्डर प्लेस हो गया/);
  assert.deepEqual(placed.tools, ["place_order", "track_order", "view_cart"]);
  assert.deepEqual((await approve(phrase, fresh.nonce)).tools, []);
  assert.equal(await db.order.count({ where: { userId: user.id } }), 1);
});
test("approval cannot cross sessions and expensive orders need two separate turns", async () => {
  const { token } = await evalUser("veg");
  const other = await evalUser("veg");
  await request("/api/profile", 200, { budget: 5000 }, token, "PATCH");
  const { approval } = await chat(token, "order 10 masala dosas");
  assert.ok(approval && approval.total > 2000);
  const yes = {
    kind: "text" as const,
    message: "Yes, place it.",
    nonce: approval.nonce,
  };
  assert.equal((await chat(other.token, yes)).order, undefined);
  const second = await chat(token, yes);
  assert.ok(second.approval?.extra);
  assert.notEqual(approval.nonce, second.approval.nonce);
  assert.ok(
    (
      await chat(token, {
        ...yes,
        message: "Haan, order place kar do!",
        nonce: second.approval.nonce,
      })
    ).order,
  );
});
test("memory only recalls delivered dishes in the current account and city, with live prices and restrictions", async () => {
  const { token, user } = await evalUser("veg");
  const { token: other } = await evalUser("veg");
  const place = async (dishId: string) => {
    await request("/api/cart/items", 200, { dishId }, token);
    const { confirmationId } = await request(
      "/api/orders/preview",
      200,
      {},
      token,
    );
    return request(
      "/api/orders/place",
      201,
      { confirmationId, confirmed: true },
      token,
    );
  };
  const cancelled = await place("D0001");
  await request("/api/orders/" + cancelled.orderId + "/cancel", 200, {}, token);
  await place("D0003");
  assert.equal((await chat(token, "my usual")).offers, undefined);
  await db.order.updateMany({
    where: { userId: user.id, status: "PLACED" },
    data: { status: "DELIVERED" },
  });
  const recall = await chat(token, "order my usual from Chaat Hub 1");
  assert.equal(recall.offers?.length, 1, recall.error ?? recall.text);
  assert.equal(recall.offers[0]!.dish.id, "D0003");
  assert.equal(recall.offers[0]!.dish.price, 343);
  assert.equal(recall.approval, undefined);
  assert.equal((await request("/api/cart", 200, undefined, token)).total, 0);
  assert.equal((await chat(other, "my usual")).offers, undefined);
  assert.equal((await chat(token, "under 300")).offers, undefined);
  assert.equal((await chat(token, "my usual under 300")).offers, undefined);
  assert.equal((await chat(token, "my usual")).offers?.length, 1);
  await request("/api/profile", 200, { allergens: ["gluten"] }, token, "PATCH");
  assert.equal((await chat(token, "first")).approval, undefined);
  assert.equal((await chat(token, "same as last time")).offers, undefined);
  await request(
    "/api/profile",
    200,
    { city: "Mumbai", address: "Test delivery", allergens: [] },
    token,
    "PATCH",
  );
  assert.match((await chat(token, "my usual")).text, /Mumbai/);
});
test("personalized recommendations are read-only until chosen and respect cart constraints", async () => {
  const { token } = await evalUser("veg");
  const response = await chat(
    token,
    "Suggest breakfast under 300 without dairy in 45 minutes",
  );
  assert.ok(response.offers?.length, response.error ?? response.text);
  assert.equal(
    response.events.find((e) => e.type === "offers")?.context?.meal,
    "breakfast",
  );
  assert.equal(
    response.events.find((e) => e.type === "offers")?.context?.weather,
    null,
  );
  for (const { dish, reason } of response.offers) {
    assert.ok(
      reason &&
        dish.price < 300 &&
        dish.etaMinutes <= 45 &&
        dish.vegType === "veg",
    );
    assert.ok(!dish.allergens.some((a) => a === "peanut" || a === "dairy"));
  }
  assert.deepEqual(response.tools, ["view_cart", "search_restaurants"]);
  const picked = await chat(token, "first");
  assert.equal(picked.approval?.items[0]!.dish.id, response.offers[0]!.dish.id);
  assert.equal(picked.order, undefined);
  assert.equal(
    (await request("/api/cart", 200, undefined, token)).rules.maxTotal,
    299,
  );
  const next = await chat(token, "Suggest dinner");
  assert.deepEqual(next.tools, ["view_cart", "get_menu"]);
  for (const { dish } of next.offers ?? []) {
    assert.equal(dish.restaurantId, response.offers[0]!.dish.restaurantId);
    assert.ok(dish.price + picked.approval!.total < 300);
  }
  await chat(token, "clear my cart");
  await request("/api/cart/items", 200, { dishId: "D0001" }, token);
  await request("/api/profile", 200, { budget: 700 }, token, "PATCH");
  const full = await chat(token, "Suggest something for me");
  assert.ok(full.offers?.length, full.error ?? full.text);
  assert.ok(
    full.offers.every(
      (o) => o.dish.restaurantId === "R001" && o.dish.price <= 357,
    ),
  );
});
test("alternatives keep explicit restrictions, require a fresh choice and expire on reset or cart changes", async () => {
  const { token } = await evalUser("nonveg");
  const miss =
    "show me vegetarian pizza under ₹300 in 40 minutes without dairy";
  await chat(token, miss);
  const alternate = await chat(token, "ker do");
  assert.ok(alternate.offers?.length);
  assert.equal(alternate.approval, undefined);
  assert.equal(alternate.order, undefined);
  assert.ok(!alternate.tools.includes("add_to_cart"));
  await chat(token, miss);
  const explicit = await chat(token, "Yes, place it.");
  assert.deepEqual(explicit.tools, []);
  assert.equal(explicit.offers, undefined);
  const initial = await chat(token, miss);
  assert.equal(initial.offers, undefined);
  assert.ok(initial.events.some((e) => e.type === "alternatives"));
  const response = await chat(token, "yes");
  assert.ok(response.offers?.length, response.error ?? response.text);
  assert.equal(response.approval, undefined);
  assert.equal(response.order, undefined);
  for (const { dish } of response.offers) {
    assert.ok(
      dish.price < 300 && dish.etaMinutes <= 40 && dish.vegType === "veg",
    );
    assert.ok(!dish.allergens.includes("dairy"));
  }
  const preview = await chat(token, "first");
  assert.ok(preview.approval);
  await request("/api/genie/reset", 204, {}, token);
  assert.equal(
    (
      await chat(token, {
        kind: "text",
        message: "yes",
        nonce: preview.approval.nonce,
      })
    ).order,
    undefined,
  );
  await chat(token, "clear cart");
  await chat(token, miss);
  await request("/api/cart/items", 200, { dishId: "D0001" }, token);
  assert.equal((await chat(token, "Show alternatives")).offers, undefined);
  assert.equal((await request("/api/cart", 200, undefined, token)).total, 343);
});
test("make it two refines unchosen offers without adding a dish or forgetting restrictions", async () => {
  const { token } = await evalUser("nonveg");
  await request("/api/profile", 200, { budget: 1000 }, token, "PATCH");
  const first = await chat(token, "show me veg dosa under ₹750 without dairy");
  assert.ok(first.offers?.length);
  const two = await chat(token, "make it two");
  assert.ok(two.offers?.length, two.error ?? two.text);
  assert.equal(two.events.find((e) => e.type === "offers")?.quantity, 2);
  assert.equal(two.approval, undefined);
  for (const { dish } of two.offers) {
    assert.match(dish.name, /dosa/i);
    assert.ok(
      dish.vegType === "veg" &&
        dish.price * 2 < 750 &&
        !dish.allergens.includes("dairy"),
    );
  }
  assert.equal((await request("/api/cart", 200, undefined, token)).total, 0);
  const choice = await chat(token, "first");
  assert.equal(choice.approval?.items[0]?.quantity, 2);
});
test("an impossible quantity is explained and only an explicit reply can request fewer servings", async () => {
  const { token } = await evalUser("veg");
  await request(
    "/api/profile",
    200,
    { city: "Pune", address: "Pune demo", budget: 400 },
    token,
    "PATCH",
  );
  const miss = await chat(token, "order 10 paneer biryanis");
  assert.equal(
    miss.events.find((e) => e.type === "alternatives")?.prompt,
    "Show alternatives for 4",
  );
  assert.match(miss.text, /at most 4 servings/);
  const browse = await chat(token, "yes");
  assert.equal(browse.events.find((e) => e.type === "offers")?.quantity, 4);
  assert.equal((await request("/api/cart", 200, undefined, token)).total, 0);
});
test("out-of-range quantities, negation, unverified exclusions and unknown dishes do not change the cart", async () => {
  const { token } = await evalUser("veg");
  for (const message of [
    "order 100 dosas",
    "order dosa under 1 minute",
    "order a pizza under 300",
    "order a paneer burger under 500",
    "order a spicy dosa without sesame",
    "order a dosa, no peanuts and sesame",
    "do not order anything, just show me spicy dosa",
    "dosa order mat karo",
    "order peanut chikki under ₹500",
    "order a zorblox under ₹300",
  ]) {
    const result = await chat(token, message);
    assert.equal(result.approval, undefined, message);
    assert.ok(!result.tools.includes("add_to_cart"), message);
  }
  assert.equal((await request("/api/cart", 200, undefined, token)).total, 0);
});
test("the planner preserves precise dish names, exclusive time limits and stricter diets", () => {
  for (const name of [
    "Kung Pao Chicken",
    "Peanut Chikki",
    "Chicken Kathi Roll",
    "Fruit Custard",
    "Dal Makhani",
  ])
    assert.equal(localPlan("Order " + name).dish, name.toLowerCase());
  assert.equal(localPlan("I am vegetarian, show non-veg options").diet, "veg");
  assert.equal(localPlan("non vegetarian food").diet, "nonveg");
  assert.equal(
    localPlan("order dosa under 30 minutes for no more than ₹300")
      .maxEtaMinutes,
    29,
  );
  assert.equal(
    localPlan("order dosa under 30 minutes for no more than ₹300").maxTotal,
    300,
  );
});
test("a model proposal cannot silently swap a requested dish or convert browsing into a cart edit", async () => {
  for (const intent of ["add", "remove", "swap", "set"]) {
    const plan = await planTurn(
      "Show me masala dosa",
      [],
      "fixture",
      async () =>
        Response.json({
          steps: [
            {
              type: "function_call",
              name: "plan_meal",
              arguments: { intent, dish: "chicken" },
            },
          ],
        }),
    );
    assert.equal(plan.mode, "gemini");
    assert.equal(plan.plan.intent, "browse");
    assert.equal(plan.plan.dish, "masala dosa");
  }
});
test("Gemini keeps clear orders, meal filters and ambiguous requests distinct", async () => {
  async function proposed(message: string, args: object) {
    const result = await planTurn(message, [], "fixture", async () =>
      Response.json({
        steps: [{ type: "function_call", name: "plan_meal", arguments: args }],
      }),
    );
    assert.equal(result.mode, "gemini");
    return result.plan;
  }

  const lunch = await proposed("get me a light jain lunch", {
    intent: "browse",
    dish: "light lunch",
    diet: "jain",
  });
  assert.equal(lunch.dish, undefined);
  assert.equal(lunch.diet, "jain");
  assert.equal(lunch.maxSpice, 2);
  assert.equal(lunch.intent, "browse");
  const vague = await proposed("something nice", {
    intent: "browse",
    dish: "gourmet special",
  });
  assert.equal(vague.intent, "clarify");
  assert.equal(vague.dish, undefined);
  const named = await proposed("Any falafel nearby?", {
    intent: "browse",
    dish: "falafel",
  });
  assert.equal(named.intent, "browse");
  assert.equal(named.dish, "falafel");

  const dosa = await proposed(
    "Order a spicy dosa under ₹300 in 30 minutes without peanuts",
    {
      intent: "browse",
      dish: "dosa",
      minSpice: 3,
      maxTotal: 300,
    },
  );
  assert.equal(dosa.intent, "add");
  assert.equal(dosa.maxTotal, 299);
  assert.equal(dosa.minSpice, 4);
  assert.deepEqual(dosa.allergens, ["peanut"]);
  const dessert = await proposed("Mujhe ek dessert chahiye", {
    intent: "clarify",
    dish: "dessert",
    quantity: 1,
  });
  assert.equal(dessert.intent, "add");
  assert.equal(dessert.dish, "desserts");
  for (const query of [
    "Can I order a dosa?",
    "Order dosa or idli",
    "Show me dosa to order",
    "Don't order dosa",
  ]) {
    const suggestion = await proposed(query, { intent: "add", dish: "dosa" });
    assert.notEqual(suggestion.intent, "add", query);
  }
});
test("Gemini function calls have bounded authority and an offline fallback", async () => {
  const fake: typeof fetch = async (_url, options) => {
    assert.equal(JSON.parse(String(options?.body)).tools[0].name, "plan_meal");
    return Response.json({
      steps: [
        {
          type: "function_call",
          name: "plan_meal",
          arguments: {
            intent: "browse",
            dish: "paneer",
            maxTotal: 1000,
            diet: "nonveg",
          },
        },
      ],
    });
  };
  const result = await planTurn(
    "show me veg food without dairy under ₹300",
    [],
    "test",
    fake,
  );
  assert.equal(result.mode, "gemini");
  assert.equal(result.plan.dish, "paneer");
  assert.equal(result.plan.maxTotal, 299);
  assert.equal(result.plan.diet, "veg");
  assert.deepEqual(result.plan.allergens, ["dairy"]);
  const bad = await planTurn("something nice", [], "test", async () =>
    Response.json({
      steps: [
        {
          type: "function_call",
          name: "place_order",
          arguments: { confirmed: true },
        },
      ],
    }),
  );
  assert.equal(bad.mode, "fallback");
  assert.equal(bad.plan.intent, "clarify");
  assert.equal(localPlan("order a light Jain lunch").diet, "jain");
});
