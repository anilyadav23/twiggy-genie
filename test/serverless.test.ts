import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createApp } from "../src/app.js";
import { authenticate } from "../src/auth.js";
import { beginTurn, resetConversation } from "../src/genie/session.js";
import type { Event } from "../src/genie/protocol.js";
import { db, evalUser, request } from "./helpers.js";

delete process.env.GEMINI_API_KEY;

test("serverless chat follows a choice and preview across independent instances", async (t) => {
  process.env.VERCEL = "1";
  const servers = [
    createApp(db).listen(0, "127.0.0.1"),
    createApp(db).listen(0, "127.0.0.1"),
  ];
  t.after(async () => {
    delete process.env.VERCEL;
    await Promise.all(
      servers.map(
        (s) => new Promise<void>((resolve) => s.close(() => resolve())),
      ),
    );
  });
  await Promise.all(
    servers.map((s) =>
      s.listening ? Promise.resolve() : once(s, "listening"),
    ),
  );
  const { token } = await evalUser("veg");
  async function chat(index: number, message: string) {
    const addr = servers[index]!.address();
    assert.ok(addr && typeof addr === "object");
    const r = await fetch("http://127.0.0.1:" + addr.port + "/api/genie/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        authorization: "Bearer " + token,
      },
      body: JSON.stringify({ kind: "text", message }),
    });
    assert.equal(r.status, 200);
    const events: Event[] = (await r.text())
      .trim()
      .split("\n\n")
      .map((x) => JSON.parse(x.slice(6)));
    assert.equal(events.at(-1)?.type, "done");
    assert.ok(!events.some((e) => e.type === "error" || e.type === "order"));
    return events;
  }
  const offers = (await chat(0, "Masala dosa dikhao")).find(
    (e) => e.type === "offers",
  )?.offers;
  assert.ok(offers?.[1]);
  const preview = (await chat(1, "second one")).find(
    (e) => e.type === "approval",
  )?.approval;
  assert.equal(preview?.items[0]?.dish.id, offers[1].dish.id);
  const next = (await chat(0, "how much is it?")).find(
    (e) => e.type === "approval",
  )?.approval;
  assert.ok(next && next.nonce !== preview?.nonce);
  await chat(1, "Abhi nahi");
  assert.equal(
    (await request("/api/genie/state", 200, undefined, token)).orders.length,
    0,
  );
});

test("a chat turn excludes concurrent writers, recovers after a crash and expires idle state", async () => {
  const { token } = await evalUser("veg");
  const session = await authenticate(db, "Bearer " + token);
  assert.ok(session);
  const { tokenHash } = session;
  const claims = await Promise.all([
    beginTurn(db, tokenHash),
    beginTurn(db, tokenHash),
  ]);
  assert.equal(claims.filter(Boolean).length, 1);
  assert.equal(await resetConversation(db, tokenHash), false);
  const first = claims[0] ?? claims[1]!;
  await db.session.update({
    where: { tokenHash },
    data: { genieBusyUntil: new Date(0) },
  });
  const recovered = await beginTurn(db, tokenHash);
  assert.ok(recovered);
  await assert.rejects(first.finish(), /expired/);
  recovered.state.hinglish = true;
  await recovered.finish();
  await db.session.update({
    where: { tokenHash },
    data: { genieUntil: new Date(0) },
  });
  const fresh = await beginTurn(db, tokenHash);
  assert.ok(fresh);
  assert.deepEqual(fresh.state, {});
  await fresh.finish();
  assert.equal(await resetConversation(db, tokenHash), true);
});
