// Optional Windows x64 developer database. No system service or global install.
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  writeFileSync,
  unlinkSync,
  readFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { parse } from "dotenv";
import pg from "pg";

const data = resolve(".local/pgdata");
const bin = resolve("node_modules/@embedded-postgres/windows-x64/native/bin");
const port = 55432;
const command = process.argv[2];
if (!existsSync(resolve(bin, "pg_ctl.exe")))
  throw Error(
    "Windows x64 binaries missing. Use your own PostgreSQL DATABASE_URL or install optional dependencies.",
  );
const ctl = resolve(bin, "pg_ctl.exe");
const running = () =>
  spawnSync(ctl, ["-D", data, "status"], { stdio: "ignore", windowsHide: true })
    .status === 0;
const run = (tool, args) =>
  execFileSync(tool, args, { stdio: "inherit", windowsHide: true });
if (command === "stop") {
  if (running()) run(ctl, ["-D", data, "-m", "fast", "-w", "stop"]);
  process.exit(0);
}
if (command !== "start") throw Error("Expected start or stop");
mkdirSync(".local", { recursive: true });
if (!existsSync(".env")) {
  if (existsSync(data))
    throw Error(
      "Restore your local .env before starting this existing cluster.",
    );
  const secret = randomBytes(32).toString("hex");
  writeFileSync(
    ".env",
    "DATABASE_URL=postgresql://twiggy:" +
      secret +
      "@127.0.0.1:" +
      port +
      "/twiggy\nHOST=127.0.0.1\nPORT=3000\nENABLE_EVAL_TOKENS=true\n",
    { flag: "wx", mode: 0o600 },
  );
}
const url = new URL(parse(readFileSync(".env")).DATABASE_URL);
if (
  url.hostname !== "127.0.0.1" ||
  url.port !== String(port) ||
  url.username !== "twiggy" ||
  url.pathname !== "/twiggy" ||
  !url.password ||
  url.search
) {
  throw Error(
    "Use db:setup directly for an external DATABASE_URL. db:start only manages the local development cluster.",
  );
}
if (!existsSync(resolve(data, "PG_VERSION"))) {
  const pw = resolve(".local/init-password");
  writeFileSync(pw, decodeURIComponent(url.password) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  try {
    run(resolve(bin, "initdb.exe"), [
      "-D",
      data,
      "-U",
      "twiggy",
      "--pwfile=" + pw,
      "--encoding=UTF8",
      "--locale=C",
      "--auth=scram-sha-256",
    ]);
  } finally {
    unlinkSync(pw);
  }
}
if (!running())
  run(ctl, [
    "-D",
    data,
    "-l",
    resolve(".local/postgres.log"),
    "-o",
    "-h 127.0.0.1 -p " + port,
    "-w",
    "start",
  ]);
const db = new pg.Client({ connectionString: new URL("/postgres", url).href });
await db.connect();
try {
  const result = await db.query(
    "SELECT 1 FROM pg_database WHERE datname='twiggy'",
  );
  if (!result.rowCount) await db.query("CREATE DATABASE twiggy");
  console.log("Local PostgreSQL ready at 127.0.0.1:" + port + "/twiggy");
} finally {
  await db.end();
}
