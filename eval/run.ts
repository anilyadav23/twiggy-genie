import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createDb } from "../src/db.js";
import { createApp } from "../src/app.js";
import { authenticate } from "../src/auth.js";
import type { Event, Turn } from "../src/genie/protocol.js";
import { sha256 } from "../prisma/dataset.js";
import { loadCases, type Scenario } from "./cases.js";
import { Judge } from "./grade.js";
import { groupByText, scorecard, summary, type Row } from "./report.js";
import { comparison, localSuggestion, verifiedRoute } from "./compare.js";
import { meter, ratesFromEnv } from "./usage.js";
import { usageChannel, retryChannel, modelName } from "../src/genie/planner.js";

// Isolate the deterministic run from any developer key in .env.
const args = process.argv.slice(2);
const compare = args.includes("--compare");
const recheck = args.includes("--recheck");
if (
  args.some(
    (v) => !["--gemini", "--strict", "--compare", "--recheck"].includes(v),
  ) ||
  (recheck && args.length !== 1) ||
  (compare && args.includes("--gemini"))
)
  throw Error(
    "Supported options: [--gemini | --compare] [--strict], or --recheck alone",
  );
const live = recheck || compare || args.includes("--gemini");
process.env.ENABLE_WEATHER = "false";
const key = live ? process.env.GEMINI_API_KEY?.trim() : undefined;
if (live && !key)
  throw Error("Set GEMINI_API_KEY for a live evaluation or run npm run eval.");
const rpm =
  live && process.env.EVAL_GEMINI_RPM
    ? Number(process.env.EVAL_GEMINI_RPM)
    : undefined;
if (rpm !== undefined && (!Number.isSafeInteger(rpm) || rpm < 1))
  throw Error("EVAL_GEMINI_RPM must be a positive integer.");
const rates = live ? ratesFromEnv() : undefined;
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
async function run(task: Scenario, gemini: boolean): Promise<Row> {
  const usage = meter(gemini ? rates : undefined);
  usageChannel.subscribe(usage.record);
  retryChannel.subscribe(usage.retry);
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
      ...(gemini ? [row.modes.join(",") || "no planner"] : []),
      ...row.violations,
      ...row.issues,
    );
    return row;
  } finally {
    usageChannel.unsubscribe(usage.record);
    retryChannel.unsubscribe(usage.retry);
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
  if (recheck) {
    // Only replay fallback IDs. Load prompts and profiles from the original
    // dataset and keep these diagnostics out of the paired results.
    const prior = JSON.parse(await readFile(".local/eval-gemini.json", "utf8"));
    if (prior.datasetSha256 !== sha256 || prior.planner !== modelName())
      throw Error("Run eval:compare with this dataset and model first.");
    const rows: Row[] = [];
    for (const task of [...samples, ...probes]) {
      const original = [...prior.results, ...prior.supplemental].find(
        (r) => r.id === task.id,
      );
      if (!original?.modes.includes("fallback")) continue;
      if (rows.length && rpm) await delay(Math.ceil(60_000 / rpm));
      const row = await run(task, true);
      rows.push(row);
      if (!verifiedRoute(row) || row.status === "fail") process.exitCode = 1;
    }
    await writeFile(
      ".local/recheck.json",
      JSON.stringify(rows, null, 2) + "\n",
    );
    console.log(
      "Diagnostic rechecks only. The benchmark reports are unchanged.",
      rows.length,
    );
  } else if (compare) {
    const local = await suite(false);
    const remote = await suite(true);
    const report = comparison(local.results, remote.results, remote.planner);
    await writeFile(".local/comparison.md", report);
    console.log(report.split("## Case details")[0]);
    console.log("Comparison saved to .local/comparison.md");
  } else await suite(live);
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

async function suite(gemini: boolean) {
  if (gemini) process.env.GEMINI_API_KEY = key!;
  else delete process.env.GEMINI_API_KEY;
  const results: Row[] = [],
    supplemental: Row[] = [];
  let nextStart = 0;
  for (const task of [...samples, ...probes]) {
    // One planning turn per scenario. Keep quota pacing outside measured latency.
    if (gemini && rpm && !localSuggestion(task)) {
      if (nextStart > performance.now())
        await delay(nextStart - performance.now());
      nextStart = performance.now() + Math.ceil(60_000 / rpm);
    }
    const row = await run(task, gemini);
    (typeof task.id === "number" ? results : supplemental).push(row);
  }
  const report = {
    datasetSha256: sha256,
    node: process.version,
    planner: gemini ? modelName() : "local",
    ratesUsdPerMillion: gemini ? (rates ?? null) : null,
    samples: summary(results),
    byText: groupByText(results),
    probes: summary(supplemental),
    results,
    supplemental,
  };
  await mkdir(".local", { recursive: true });
  const file = compare
    ? ".local/eval-" + (gemini ? "gemini" : "local")
    : ".local/eval";
  const unverified =
    gemini &&
    (!report.samples.modelCalls ||
      ![...results, ...supplemental].every(verifiedRoute));
  const warning = unverified
    ? "> **Incomplete Gemini run.** Raw outcomes below may include local fallback. Check planner modes in the JSON report before comparing results.\n\n"
    : "";
  await writeFile(file + ".json", JSON.stringify(report, null, 2) + "\n");
  await writeFile(file + ".md", warning + scorecard(report));
  if (warning) console.warn(warning.trim());
  console.log(
    JSON.stringify({ samples: report.samples, probes: report.probes }, null, 2),
  );
  console.log("Details saved to " + file + ".json and " + file + ".md");
  if (
    report.samples.failed ||
    report.probes.passed !== probes.length ||
    (args.includes("--strict") && report.samples.blocked) ||
    unverified
  )
    process.exitCode = 1;
  return report;
}
