import { isDeepStrictEqual } from "node:util";
import { command } from "../src/genie/hinglish.js";
import { requestKind } from "../src/genie/suggestions.js";
import { summary, type Row } from "./report.js";

// Personalized recommendations deliberately bypass the model, including
// "whatever they recommend". Never count those responses as Gemini calls.
export function localSuggestion(row: Pick<Row, "text">) {
  return !!requestKind(command(row.text).replace(/[?!]+$/, ""));
}

export function verifiedRoute(row: Row) {
  if (localSuggestion(row)) {
    return (
      row.usage.modelCalls === 0 &&
      row.modes.length === 1 &&
      row.modes[0] === "local"
    );
  }
  return (
    row.usage.modelCalls > 0 &&
    row.usage.modelCalls === row.modes.length &&
    row.modes.every((mode) => mode === "gemini")
  );
}

export function comparison(local: Row[], live: Row[], model: string) {
  const scenario = (r: Row) => [r.id, r.text, r.profile, r.expect];
  if (
    local.length !== 40 ||
    local.some((r, i) => r.id !== i + 1 || r.usage.modelCalls !== 0) ||
    !isDeepStrictEqual(local.map(scenario), live.map(scenario))
  )
    throw Error("Expected the same 40 ordered scenarios and a local baseline.");

  const a = summary(local),
    b = summary(live);
  const modelCases = live.filter((r) => !localSuggestion(r));
  const verified = modelCases.filter(verifiedRoute);
  const complete = modelCases.length > 0 && live.every(verifiedRoute);
  const delta = Number((b.successPct - a.successPct).toFixed(2));
  const score = (s: typeof a) =>
    s.passed + "/" + s.cases + " (" + s.successPct + "%)";
  const changed = live
    .filter((r, i) => r.status !== local[i]!.status)
    .map((r) => r.id);
  const missing = live.filter((r) => !verifiedRoute(r)).map((r) => r.id);
  return [
    "# Local and Gemini planner comparison",
    "",
    "Model **" +
      model +
      "** · Twiggy v1 · " +
      verified.length +
      "/" +
      modelCases.length +
      " verified Gemini cases.",
    "",
    "The full score includes recommendations handled locally by design. The following case IDs use this route — " +
      live
        .filter(localSuggestion)
        .map((r) => r.id)
        .join(", ") +
      ".",
    "",
    complete
      ? "Change in task success with Gemini enabled — **" +
        (delta > 0 ? "+" : "") +
        delta +
        "** percentage points."
      : "**Incomplete live run.** No Gemini score or delta. Unverified cases — " +
        missing.join(", ") +
        ".",
    "",
    "| Measure | Local | " + (complete ? "Gemini-enabled" : "Mixed run") + " |",
    "| --- | ---: | ---: |",
    "| Task success | " +
      score(a) +
      " | " +
      (complete ? score(b) : "Withheld") +
      " |",
    "| Model-eligible cases only | " +
      score(summary(local.filter((r) => !localSuggestion(r)))) +
      " | " +
      (complete ? score(summary(modelCases)) : "Withheld") +
      " |",
    ...(
      [
        ["Blocked", "blocked"],
        ["Failed", "failed"],
        ["Constraint violations", "violations"],
        ["Mean MCP calls", "meanCalls"],
        ["Mean latency (ms)", "meanMs"],
        ["Median latency (ms)", "p50Ms"],
        ["p95 latency (ms)", "p95Ms"],
        ["Model planning calls", "modelCalls"],
        ["Additional HTTP retries", "providerRetries"],
        ["Fallback cases", "fallbackCases"],
        ["Input tokens", "inputTokens"],
        ["Output tokens", "outputTokens"],
        ["Thinking tokens", "thoughtTokens"],
        ["Estimated cost of reported tokens (USD)", "modelCostUsd"],
      ] as const
    ).map(
      ([label, key]) =>
        "| " + label + " | " + a[key] + " | " + (b[key] ?? "Unknown") + " |",
    ),
    "",
    "Changed task statuses — " + (changed.join(", ") || "none") + ".",
    "",
    "Both runs use fresh profiles on the same local app and database. Times include model round trips and exclude pacing between cases. The nine safety checks are separate.",
    "",
    "## Case details",
    "",
    "| ID | City | Local | Second run | Planner | Local ms | Second run ms | Second run outcome |",
    "| --- | --- | --- | --- | --- | ---: | ---: | --- |",
    ...live.map(
      (r, i) =>
        "| " +
        [
          r.id,
          r.profile.city,
          local[i]!.status,
          r.status,
          verifiedRoute(r)
            ? localSuggestion(r)
              ? "Local suggestion"
              : "Gemini"
            : "Unverified (" + (r.modes.join(", ") || "no mode") + ")",
          local[i]!.latencyMs,
          r.latencyMs,
          [...r.violations, ...r.issues].join(", ") || r.outcome,
        ].join(" | ") +
        " |",
    ),
    "",
  ].join("\n");
}
