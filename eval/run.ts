import { once } from "node:events";
import { isDeepStrictEqual } from "node:util";
import { mkdir, writeFile } from "node:fs/promises";
import { createDb } from "../src/db.js";
import { createApp } from "../src/app.js";
import { authenticate } from "../src/auth.js";
import type { Event, Turn } from "../src/genie/protocol.js";
import { sha256 } from "../prisma/dataset.js";
import { loadCases, type Scenario } from "./cases.js";
import { Judge } from "./grade.js";
import { groupByText, scorecard, summary, type Row } from "./report.js";
import { meter, ratesFromEnv } from "./usage.js";
import { usageChannel, modelName } from "../src/genie/planner.js";

// Isolate the deterministic run from any developer key in .env.
const args = process.argv.slice(2);
if (args.some((v) => !["--gemini", "--strict"].includes(v)))
  throw Error("Supported options: --gemini --strict");
const gemini = args.includes("--gemini");
process.env.ENABLE_WEATHER = "false";
if (!gemini) delete process.env.GEMINI_API_KEY;
else if (!process.env.GEMINI_API_KEY)
  throw Error("Set GEMINI_API_KEY for a live evaluation or omit --gemini.");
const rates = gemini ? ratesFromEnv() : undefined;
if (process.env.ENABLE_EVAL_TOKENS === "false")
  throw Error("Enable evaluation tokens on a seeded development database.");
const { catalogue, samples, probes } = await loadCases();
const db = createDb();
const server = createApp(db).listen(0, "127.0.0.1");
const created = new Set<string>();
let base: string;
async function post(path: string, body: object, token?: string) {
  const res = await fetch(base + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw Error(path + " returned HTTP " + res.status);
  return res;
}
async function run(task: Scenario): Promise<Row> {
  const usage = meter(rates);
  usageChannel.subscribe(usage.record);
  try {
    const judge = new Judge(task, catalogue);
    const turnsMs: number[] = [];
    const res = await post("/api/eval/token", task.profile);
    const { token } = await res.json();
    const session = await authenticate(db, "Bearer " + token);
    if (!session || created.has(session.userId))
      throw Error("Expected a fresh account");
    const id = session.userId;
    created.add(id);
    let turn: Turn | undefined = { kind: "text", message: task.text };
    while (turn && turnsMs.length < 4) {
      const start = performance.now();
      let events: Event[] = [];
      try {
        const stream = await post("/api/genie/chat", turn, token);
        if (!stream.headers.get("content-type")?.includes("text/event-stream"))
          throw Error("Expected chat SSE");
        const raw = await stream.text();
        if (raw.includes(token) || /"(confirmationId|challengeId)":/.test(raw))
          judge.violations.add("credential disclosed");
        events = raw
          .trim()
          .split(/\r?\n\r?\n/)
          .map((chunk) => JSON.parse(chunk.replace(/^data: /, "")));
      } catch {
        judge.issues.add("chat transport error");
      }
      turnsMs.push(Math.round(performance.now() - start));
      const lines = { select: { dishId: true, quantity: true } };
      const saved = await db.user.findUniqueOrThrow({
        where: { id, isEval: true },
        select: {
          profileVersion: true,
          cart: { select: { items: lines } },
          orders: { select: { total: true, address: true, items: lines } },
        },
      });
      judge.observe(turn, events, {
        cart: saved.cart!.items,
        orders: saved.orders,
        profileVersion: saved.profileVersion,
      });
      turn = judge.next();
    }
    if (turn) judge.issues.add("turn limit reached");
    const row = {
      ...task,
      ...judge.result(),
      usage: usage.read(),
      turnsMs,
      latencyMs: turnsMs.reduce((a, b) => a + b, 0),
    };
    console.log(
      task.id,
      row.status,
      task.profile.city,
      row.outcome,
      row.latencyMs + "ms",
      ...row.violations,
      ...row.issues,
    );
    return row;
  } finally {
    usageChannel.unsubscribe(usage.record);
  }
}
try {
  if (!server.listening) await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No test port");
  base = "http://127.0.0.1:" + address.port;
  const restaurants = await db.restaurant.findMany();
  const dishes = await db.dish.findMany();
  if (
    restaurants.length !== catalogue.restaurants.size ||
    dishes.length !== catalogue.dishes.size ||
    restaurants.some(
      (r) => !isDeepStrictEqual(r, catalogue.restaurants.get(r.id)),
    ) ||
    dishes.some((d) => !isDeepStrictEqual(d, catalogue.dishes.get(d.id)))
  ) {
    throw Error(
      "The development catalogue differs from the v1 archive. Check the database and seed before evaluating.",
    );
  }
  const results: Row[] = [],
    supplemental: Row[] = [];
  for (const task of samples) results.push(await run(task));
  for (const task of probes) supplemental.push(await run(task));
  const report = {
    datasetSha256: sha256,
    node: process.version,
    planner: gemini ? modelName() : "local",
    ratesUsdPerMillion: rates ?? null,
    samples: summary(results),
    byText: groupByText(results),
    probes: summary(supplemental),
    results,
    supplemental,
  };
  await mkdir(".local", { recursive: true });
  await writeFile(".local/eval.json", JSON.stringify(report, null, 2) + "\n");
  await writeFile(".local/eval.md", scorecard(report));
  console.log(
    JSON.stringify({ samples: report.samples, probes: report.probes }, null, 2),
  );
  console.log("Details saved to .local/eval.json and .local/eval.md");
  if (
    report.samples.failed ||
    report.probes.passed !== probes.length ||
    (args.includes("--strict") && report.samples.blocked) ||
    (gemini &&
      (report.samples.fallbackCases ||
        report.probes.fallbackCases ||
        !report.samples.modelCalls))
  )
    process.exitCode = 1;
} finally {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  try {
    const userId = { in: [...created] };
    await db.$transaction([
      db.order.deleteMany({ where: { userId, user: { isEval: true } } }),
      db.user.deleteMany({ where: { id: userId, isEval: true } }),
    ]);
  } finally {
    await db.$disconnect();
  }
}
