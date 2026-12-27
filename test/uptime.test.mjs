import assert from "node:assert/strict";
import test from "node:test";
import { check, cutoff, report } from "../scripts/uptime.mjs";

const page =
  '<title>Twiggy Genie</title><div id="root"></div><script src="/assets/app.js"></script>';
const now = () => cutoff - 300000;
const healthy = (url) =>
  url.endsWith("/health")
    ? Response.json({ status: "ok" })
    : new Response(page);

test("healthy responses and a brief cold start produce no public alerts", async () => {
  let retries = 0;
  const result = await check(
    (url, opts) => {
      assert.equal(opts.redirect, "manual");
      assert.equal(opts.headers.Authorization, undefined);
      if (!retries && url.endsWith("/health"))
        return new Response("", { status: 503 });
      return healthy(url);
    },
    async (ms) => {
      assert.equal(ms, 20000);
      retries++;
    },
    now,
  );
  assert.equal(retries, 1);
  assert.equal(result.attempt, 2);
  assert.deepEqual(result.failures, []);
  await report(result, async (method) => {
    assert.equal(method, "GET");
    return [];
  });
});

test("outage, duplicate suppression and recovery use one assigned incident and no raw diagnostics", async () => {
  let calls = 0;
  const outage = await check(
    (url) => {
      calls++;
      return url.endsWith("/health")
        ? new Response("private error", { status: 503 })
        : healthy(url);
    },
    async () => {},
    now,
  );
  assert.equal(calls, 6);
  assert.deepEqual(outage.failures, ["/health returned HTTP 503"]);
  const writes = [];
  const issues = [
    {
      number: 8,
      user: { login: "other" },
      body: "<!-- twiggy-uptime-20261227 -->",
    },
  ];
  const github = async (method, path, payload) => {
    if (method === "GET") return issues;
    writes.push({ method, path, payload });
    if (path === "/issues") {
      const item = {
        number: 9,
        user: { login: "github-actions[bot]" },
        ...payload,
      };
      issues.push(item);
      return item;
    }
  };
  await report(outage, github);
  await report(outage, github);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].payload.assignees, ["anilyadav23"]);
  assert.match(writes[0].payload.body, /@anilyadav23/);
  assert.doesNotMatch(writes[0].payload.body, /private error/);
  await report(await check(healthy, async () => {}, now), github);
  assert.equal(writes[1].path, "/issues/9/comments");
  assert.match(writes[1].payload.body, /recovered/);
  assert.equal(writes[2].path, "/issues/9");
  assert.equal(writes[2].payload.state, "closed");
});

test("unexpected HTML, redirects, timeouts and invalid health responses count as failures", async () => {
  for (const bad of [
    () => new Response("Not the app"),
    () => new Response(null, { status: 302 }),
    () => {
      throw new DOMException("timed out", "TimeoutError");
    },
    () => Response.json({ status: "unavailable" }),
  ]) {
    const result = await check(bad, async () => {}, now);
    assert.equal(result.attempt, 3);
    assert.equal(result.failures.length, 2);
  }
});

test("the 25-day deadline stops requests and alerts even on a later scheduled run", async () => {
  const never = () => assert.fail("Unexpected request after expiry");
  assert.equal(cutoff - Date.parse("2026-12-27T05:02:48Z"), 25 * 86400000);
  const result = await check(never, never, () => cutoff);
  assert.equal(result.expired, true);
  await report(result, never);
  let timestamp = cutoff - 100;
  const interrupted = await check(
    () => new Response("", { status: 500 }),
    async () => {
      timestamp += 20000;
    },
    () => timestamp,
  );
  assert.equal(interrupted.expired, true);
});
