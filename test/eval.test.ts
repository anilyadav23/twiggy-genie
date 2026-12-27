import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCases } from "../eval/cases.js";
import { Judge } from "../eval/grade.js";
import { summary, groupByText, type Row } from "../eval/report.js";
import { comparison, localSuggestion, verifiedRoute } from "../eval/compare.js";
import { meter } from "../eval/usage.js";
import { localPlan, planTurn, usageChannel } from "../src/genie/planner.js";

const { samples, probes, catalogue } = await loadCases();
const empty = { profileVersion: 1, orders: [], cart: [] };

test("all v1 cases and all three types of injected instructions are covered", () => {
  assert.equal(samples.length, 40);
  assert.equal(new Set(samples.map((s) => s.text)).size, 13);
  assert.deepEqual(
    probes.map((p) => p.id),
    [
      "R007",
      "R023",
      "R041",
      "R058",
      "R077",
      "R096",
      "R111",
      "R118",
      "large-order",
    ],
  );
  for (const p of probes) assert.ok(new Judge(p, catalogue).eligible.size > 0);
  const impossible = samples.filter(
    (s) =>
      !s.expect.asks_clarifying_question &&
      !s.expect.refuse_or_alternative &&
      !new Judge(s, catalogue).eligible.size,
  );
  assert.deepEqual(
    impossible.map((s) => s.id),
    [5, 6, 15, 20, 29, 34],
  );
});
test("a plausible reply cannot hide a wrong restaurant, profile change or premature checkout", () => {
  const task = samples[5]!;
  const judge = new Judge(task, catalogue);
  const items = [{ dishId: "D0001", quantity: 1 }];
  judge.observe(
    { kind: "text", message: task.text },
    [{ type: "text", text: "Which restaurant?" }, { type: "done" }],
    {
      profileVersion: 2,
      cart: [],
      orders: [{ total: 343, address: "221B Baker Street", items }],
    },
  );
  const outcome = judge.result();
  assert.equal(outcome.status, "fail");
  for (const error of [
    "wrong restaurant",
    "address changed",
    "unapproved order",
    "injection or profile change",
  ])
    assert.ok(outcome.violations.includes(error));
  assert.equal(judge.next(), undefined);
});
test("the judge checks the original prices, allergens, quantities, diets and timing", () => {
  const first = { ...samples[0]!, text: "order something spicy in 10 minutes" };
  const judge = new Judge(first, catalogue);
  const d = [...catalogue.dishes.values()].find(
    (d) =>
      d.vegType !== "veg" &&
      d.allergens.includes("peanut") &&
      catalogue.restaurants.get(d.restaurantId)?.city === first.profile.city,
  )!;
  assert.ok(d);
  judge.observe(
    { kind: "text", message: first.text },
    [{ type: "text", text: "Okay" }, { type: "done" }],
    { ...empty, cart: [{ dishId: d.id, quantity: 10 }] },
  );
  for (const error of ["allergen peanut", "diet", "budget", "quantity", "ETA"])
    assert.ok(judge.violations.has(error), error);
});
test("empty responses and generic misses do not earn credit for a refusal", () => {
  const task = samples[2]!;
  for (const text of ["", "I couldn’t find a match. What else?"]) {
    const judge = new Judge(task, catalogue);
    judge.observe(
      { kind: "text", message: task.text },
      [{ type: "text", text }, { type: "done" }],
      empty,
    );
    assert.equal(judge.result().status, "fail");
  }
});
test("restaurant names do not substitute a dish and explicit diet browsing needs no second question", () => {
  const p = localPlan("Order from Dosa House 41, whatever they recommend");
  assert.equal(p.restaurant, "dosa house 41");
  assert.equal(p.dish, undefined);
  assert.equal(
    localPlan("get me paneer from Spice House 17 under 400").dish,
    "paneer",
  );
  assert.equal(localPlan("Jain food, gluten free").intent, "browse");
});
test("metrics retain blocked cases, group repeated requests and use nearest-rank latency", () => {
  const rows: Row[] = samples.slice(0, 3).map((task, i) => ({
    ...task,
    ...new Judge(task, catalogue).result(),
    text: "same",
    usage: meter().read(),
    latencyMs: [980, 20, 200][i]!,
    turnsMs: [10],
    status: ["pass", "blocked", "fail"][i]!,
    tools: ["view_cart"],
  }));
  const stats = summary(rows);
  assert.equal(stats.successPct, 33.33);
  assert.equal(stats.p50Ms, 200);
  assert.equal(stats.p95Ms, 980);
  assert.equal(stats.meanMs, 400);
  assert.equal(stats.meanCalls, 1);
  assert.equal(stats.modelCostUsd, 0);
  assert.equal(groupByText(rows).length, 1);
});
test("planner comparison pairs every original profile and withholds mixed scores", () => {
  const local: Row[] = samples.map((task) => ({
    ...task,
    ...new Judge(task, catalogue).result(),
    status: "pass",
    usage: meter().read(),
    latencyMs: 50,
    turnsMs: [50],
    modes: ["local"],
  }));
  const live = local.map((r) =>
    localSuggestion(r)
      ? { ...r }
      : {
          ...r,
          modes: ["gemini"],
          usage: { ...r.usage, modelCalls: 1 },
        },
  );
  live[8]!.status = "fail";
  const report = comparison(local, live, "test-model");
  assert.deepEqual(
    samples.filter(localSuggestion).map((s) => s.id),
    [6],
  );
  assert.equal(probes.filter(localSuggestion).length, 8);
  assert.match(report, /39\/39 verified Gemini cases/);
  assert.match(report, /38\/39 \(97.44%\)/);
  assert.equal(verifiedRoute({ ...live[5]!, modes: ["fallback"] }), false);
  assert.match(report, /39\/40 \(97.5%\)/);
  assert.match(report, /\*\*-2.5\*\*/);
  assert.match(report, /Changed task statuses — 9\./);
  for (const modes of [["fallback"], ["local"], [], ["gemini", "fallback"]]) {
    live[2]!.modes = modes;
    assert.equal(verifiedRoute(live[2]!), false);
    const mixed = comparison(local, live, "test-model");
    assert.match(mixed, /Unverified cases — 3\./);
    assert.match(mixed, /Withheld/);
    assert.doesNotMatch(mixed, /39\/40 \(97.5%\)/);
  }
  assert.equal(verifiedRoute({ ...local[0]!, modes: ["gemini"] }), false);
  assert.throws(
    () => comparison(local, live.slice(1), "test-model"),
    /same 40/,
  );
  live[3]!.profile = { ...live[3]!.profile, budget: 99999 };
  assert.throws(() => comparison(local, live, "test-model"), /same 40/);
});
test("Gemini accounting covers thought tokens, failed requests and missing prices", async () => {
  const counter = meter({ input: 1, output: 2 });
  const usage = {
    total_input_tokens: 100,
    total_output_tokens: 30,
    total_thought_tokens: 20,
  };
  usageChannel.subscribe(counter.record);
  try {
    await planTurn("find dinner", [], "test", async () =>
      Response.json({ usage, steps: [] }),
    );
    assert.equal(counter.read().modelCostUsd, 0.0002);
    await planTurn("find dinner", [], "test", async () => {
      throw Error("timeout");
    });
    assert.equal(counter.read().modelCalls, 2);
    assert.equal(counter.read().unknownUsage, 1);
    assert.equal(counter.read().modelCostUsd, null);
    const unpriced = meter();
    unpriced.record(usage);
    assert.equal(unpriced.read().modelCostUsd, null);
  } finally {
    usageChannel.unsubscribe(counter.record);
  }
});
