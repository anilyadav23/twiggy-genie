import { appendFile, readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const origin = "https://twiggy-genie-sigma-neon.vercel.app";
const repo = "anilyadav23/twiggy-genie";
const title = "Twiggy Genie is unavailable on Vercel";
const marker = "<!-- twiggy-uptime-20261227 -->";
// Exclusive end of January 31 in the project's local time zone.
export const cutoff = Date.parse("2027-02-01T00:00:00+05:30");

async function probe(path, get) {
  try {
    const r = await get(origin + path, {
      redirect: "manual",
      headers: { "Cache-Control": "no-cache" },
      signal: AbortSignal.timeout(20_000),
    });
    if (r.status !== 200) return path + " returned HTTP " + r.status;
    if (path === "/health") {
      if ((await r.json())?.status !== "ok")
        return "/health reported an unhealthy database";
    } else {
      const html = await r.text();
      if (
        !html.includes("<title>Twiggy Genie") ||
        !html.includes('id="root"') ||
        !html.includes('src="/assets/')
      )
        return "The homepage did not load the Twiggy app";
    }
  } catch (error) {
    if (error.name === "TimeoutError") return path + " timed out";
    if (error.name === "SyntaxError") return path + " returned invalid JSON";
    return path + " could not be reached";
  }
}

// Probe only the two public endpoints. Never copy response bodies or
// provider errors to a public issue. Cold starts get two more attempts.
export async function check(get = fetch, wait = sleep, now = Date.now) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (now() >= cutoff) return { expired: true };
    const failures = (
      await Promise.all(["/", "/health"].map((p) => probe(p, get)))
    ).filter(Boolean);
    const completedAt = now();
    if (completedAt >= cutoff) return { expired: true };
    if (!failures.length || attempt === 3)
      return {
        expired: false,
        failures,
        attempt,
        at: new Date(completedAt).toISOString(),
      };
    await wait(20_000);
  }
}

async function api(method, path, body) {
  const response = await fetch("https://api.github.com/repos/" + repo + path, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: "Bearer " + process.env.GH_TOKEN,
      "Content-Type": "application/json",
    },
    body: body && JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok)
    throw Error("GitHub incident API returned HTTP " + response.status);
  return response.json();
}

export async function report(result, github = api) {
  if (result.expired) return "Monitoring window ended.";
  const issues = await github(
    "GET",
    "/issues?state=open&creator=github-actions%5Bbot%5D&per_page=100",
  );
  const incident = issues.find(
    (i) =>
      !i.pull_request &&
      i.user.login === "github-actions[bot]" &&
      i.body?.startsWith(marker),
  );
  const link =
    "[Check details](https://github.com/" +
    repo +
    "/actions/runs/" +
    process.env.GITHUB_RUN_ID +
    ")";
  if (result.failures.length) {
    if (incident) return "Incident still open at #" + incident.number;
    const issue = await github("POST", "/issues", {
      title,
      assignees: ["anilyadav23"],
      body:
        marker +
        "\n@anilyadav23 [Twiggy Genie](" +
        origin +
        "/) failed three consecutive checks.\n\n" +
        result.failures.join("\n\n") +
        "\n\nConfirmed at " +
        result.at +
        ". " +
        link,
    });
    return "Opened incident #" + issue.number;
  }
  if (!incident) return "Homepage and database are healthy.";
  const path = "/issues/" + incident.number;
  await github("POST", path + "/comments", {
    body:
      "@anilyadav23 [Twiggy Genie](" +
      origin +
      "/) recovered. The homepage and [database health check](" +
      origin +
      "/health) both passed at " +
      result.at +
      ". " +
      link,
  });
  await github("PATCH", path, { state: "closed", state_reason: "completed" });
  return "Resolved incident #" + incident.number;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const file = process.env.RUNNER_TEMP + "/twiggy-health.json";
  if (process.argv[2] === "check") {
    const result = await check();
    console.log(result);
    await writeFile(file, JSON.stringify(result));
    await appendFile(
      process.env.GITHUB_OUTPUT,
      "expired=" + result.expired + "\n",
    );
  } else if (process.argv[2] === "report") {
    const message = await report(JSON.parse(await readFile(file, "utf8")));
    console.log(message);
    await appendFile(process.env.GITHUB_STEP_SUMMARY, message + "\n");
  } else throw Error("Expected check or report");
}
