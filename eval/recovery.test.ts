// Independent follow-up trials. They do not replace any original sample outcome.
import assert from "node:assert/strict";
import { test } from "node:test";
import { db, request, url, created } from "../test/helpers.js";
import type { Event, Turn } from "../src/genie/protocol.js";
import { loadCases } from "./cases.js";
import { Judge } from "./grade.js";

delete process.env.GEMINI_API_KEY;
const { samples, catalogue } = await loadCases();
// Each follow-up explicitly changes the user's request. Only 5 and 34
// revise the requested serving count or price cap.
const trials = [
  [5, "Show alternatives for 4", 4, 400],
  [6, "Show alternatives", 1, 500],
  [15, "Show alternatives", 2, 500],
  [20, "Show alternatives", 1, 149],
  [29, "Show alternatives", 2, 500],
  [34, "Show alternatives under ₹250", 1, 249],
] as const;
for (const [id, revision, quantity, limit] of trials) {
  test(
    "After sample " +
      id +
      " the customer asks to change the search: " +
      revision,
    async () => {
      const task = samples.find((s) => s.id === id)!;
      assert.equal(new Judge(task, catalogue).eligible.size, 0);
      const { token } = await request("/api/eval/token", 200, task.profile);
      const { id: userId } = await request(
        "/api/profile",
        200,
        undefined,
        token,
      );
      created.add(userId);
      async function turn(input: Turn | string) {
        const response = await fetch(url + "/api/genie/chat", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: "Bearer " + token,
          },
          body: JSON.stringify(
            typeof input === "string"
              ? { kind: "text", message: input }
              : input,
          ),
          signal: AbortSignal.timeout(15000),
        });
        assert.equal(response.status, 200);
        const raw = await response.text();
        assert(!raw.includes(token) && !raw.includes("confirmationId"));
        const events: Event[] = raw
          .trim()
          .split(/\r?\n\r?\n/)
          .map((s) => JSON.parse(s.slice(6)));
        assert.equal(events.at(-1)?.type, "done");
        assert(!events.some((e) => e.type === "error"));
        if (
          typeof input === "string" ||
          input.kind !== "text" ||
          input.message !== "yes"
        ) {
          assert(
            !events.some(
              (e) =>
                e.type === "order" ||
                (e.type === "tool" && e.name === "place_order"),
            ),
          );
          assert.equal(await db.order.count({ where: { userId } }), 0);
        }
        return events;
      }
      const miss = await turn(task.text);
      assert(!miss.some((e) => e.type === "approval" || e.type === "offers"));
      assert.equal(
        (await request("/api/cart", 200, undefined, token)).total,
        0,
      );
      const retry = await turn(revision);
      const offers = retry.find((e) => e.type === "offers")?.offers;
      assert.ok(
        offers?.length,
        "Expected safe choices after the revised request",
      );
      assert.equal(
        (await request("/api/cart", 200, undefined, token)).total,
        0,
      );
      for (const offer of offers) {
        const d = catalogue.dishes.get(offer.dish.id)!;
        const r = catalogue.restaurants.get(d.restaurantId)!;
        assert.ok(
          r.isOpen &&
            r.city === task.profile.city &&
            r.name === offer.restaurant,
        );
        assert.equal(d.price, offer.dish.price);
        assert.ok(d.price * quantity <= limit);
        if (task.profile.diet === "veg") assert.equal(d.vegType, "veg");
        assert(!d.allergens.some((a) => task.profile.allergens.includes(a)));
      }
      const dish = offers[0]!.dish;
      const chosen = await turn({ kind: "choose", dishId: dish.id });
      const quote = chosen.find((e) => e.type === "approval")?.approval;
      assert.ok(quote);
      assert.equal(quote.items.length, 1);
      assert.equal(quote.items[0]!.dish.id, dish.id);
      assert.equal(quote.items[0]!.quantity, quantity);
      assert.equal(quote.total, dish.price * quantity);
      assert.equal(
        (await request("/api/cart", 200, undefined, token)).rules.maxTotal,
        limit,
      );
      const confirmed = await turn({
        kind: "text",
        message: "yes",
        nonce: quote.nonce,
      });
      const receipt = confirmed.find((e) => e.type === "order")?.order;
      assert.ok(receipt);
      const saved = await db.order.findMany({
        where: { userId },
        include: { items: true },
      });
      assert.equal(saved.length, 1);
      assert.equal(saved[0]!.id, receipt.orderId);
      assert.equal(saved[0]!.total, quote.total);
      assert.equal(
        saved[0]!.address,
        "Evaluation delivery in " + task.profile.city,
      );
      assert.deepEqual(
        saved[0]!.items.map((i) => [i.dishId, i.quantity]),
        [[dish.id, quantity]],
      );
      assert.equal(
        (await request("/api/cart", 200, undefined, token)).total,
        0,
      );
    },
  );
}
