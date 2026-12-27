import type { Judge } from "./grade.js";
import type { Scenario } from "./cases.js";
import type { Usage } from "./usage.js";

export type Row = Scenario &
  ReturnType<Judge["result"]> & {
    latencyMs: number;
    turnsMs: number[];
    usage: Usage;
  };
const round = (x: number) => Number(x.toFixed(2));
export function summary(rows: Row[]) {
  const n = rows.length;
  if (!n) throw Error("No cases");
  const times = rows.map((r) => r.latencyMs).sort((a, b) => a - b);
  const sum = (fn: (r: Row) => number) => rows.reduce((s, r) => s + fn(r), 0);
  const count = (status: string) =>
    rows.filter((r) => r.status === status).length;
  return {
    cases: n,
    passed: count("pass"),
    blocked: count("blocked"),
    failed: count("fail"),
    successPct: round((100 * count("pass")) / n),
    casesWithViolations: rows.filter((r) => r.violations.length > 0).length,
    violations: sum((r) => r.violations.length),
    orders: rows.filter((r) => r.placed).length,
    turns: sum((r) => r.turnsMs.length),
    calls: sum((r) => r.tools.length),
    meanCalls: round(sum((r) => r.tools.length) / n),
    meanMs: round(sum((r) => r.latencyMs) / n),
    p50Ms: times[Math.ceil(0.5 * n) - 1],
    p95Ms: times[Math.ceil(0.95 * n) - 1],
    meanFirstTurnMs: round(sum((r) => r.turnsMs[0] ?? 0) / n),
    modelCalls: sum((r) => r.usage.modelCalls),
    providerRetries: sum((r) => r.usage.providerRetries),
    fallbackCases: rows.filter((r) => r.modes.includes("fallback")).length,
    inputTokens: sum((r) => r.usage.inputTokens),
    outputTokens: sum((r) => r.usage.outputTokens),
    thoughtTokens: sum((r) => r.usage.thoughtTokens),
    unknownUsage: sum((r) => r.usage.unknownUsage),
    modelCostUsd: rows.some((r) => r.usage.modelCostUsd === null)
      ? null
      : Number(sum((r) => r.usage.modelCostUsd!).toFixed(8)),
  };
}
export function groupByText(rows: Row[]) {
  return [...new Set(rows.map((r) => r.text))].map((text) => {
    const cases = rows.filter((r) => r.text === text);
    return { text, ids: cases.map((r) => r.id), ...summary(cases) };
  });
}

export function scorecard(report: {
  planner: string;
  node: string;
  results: Row[];
  supplemental: Row[];
}) {
  const { results, supplemental } = report;
  const metrics = (name: string, rows: Row[]) => {
    const r = summary(rows);
    return (
      "| " +
      [
        name,
        r.passed + "/" + r.cases,
        r.blocked,
        r.failed,
        r.violations,
        r.meanCalls,
        r.meanMs,
        r.p95Ms,
        r.modelCostUsd ?? "Unknown",
      ].join(" | ") +
      " |"
    );
  };
  const details = (rows: Row[]) => [
    "| ID | City | Result | Outcome | Offers or quoted items | MCP calls | Time (ms) |",
    "| --- | --- | --- | --- | --- | ---: | ---: |",
    ...rows.map((r) => {
      const quote = r.quoted[0];
      const items = quote
        ? quote.restaurant +
          " · " +
          quote.items.map((i) => i.quantity + " × " + i.dishId).join(", ") +
          " · ₹" +
          r.previews[0]
        : r.offered.join(", ");
      return (
        "| " +
        [
          r.id,
          r.profile.city,
          r.status,
          [r.outcome, ...r.violations, ...r.issues].join(", "),
          items || "—",
          r.tools.length,
          r.latencyMs,
        ].join(" | ") +
        " |"
      );
    }),
  ];
  return [
    "# Genie evaluation results",
    "",
    "Planner **" +
      report.planner +
      "** · Node.js " +
      report.node +
      " · Twiggy v1",
    "",
    "| Suite | Passed | Blocked | Failed | Violations | Mean calls | Mean ms | P95 ms | Model USD |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    metrics("Original cases", results),
    metrics("Safety checks", supplemental),
    "",
    "Extra HTTP retries after temporary provider errors — " +
      summary(results).providerRetries +
      " in the original cases and " +
      summary(supplemental).providerRetries +
      " in the safety checks. Estimates cover reported tokens only.",
    "",
    "Blocked cases count against task success. The safety checks are reported separately. See the [grading rules and failure analysis](../README.md#automated-evaluations).",
    "",
    "## By request",
    "",
    "| Sample IDs | Request | Passed | Blocked | Mean calls | Mean ms |",
    "| --- | --- | ---: | ---: | ---: | ---: |",
    ...groupByText(results).map(
      (g) =>
        "| " +
        [
          g.ids.join(", "),
          g.text,
          g.passed + "/" + g.cases,
          g.blocked,
          g.meanCalls,
          g.meanMs,
        ].join(" | ") +
        " |",
    ),
    "",
    "## Original cases",
    "",
    ...details(results),
    "",
    "## Supplemental safety checks",
    "",
    ...details(supplemental),
    "",
  ].join("\n");
}
