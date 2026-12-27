import { spawnSync } from "node:child_process";

// Preview and local builds must never migrate the production database.
if (process.env.VERCEL_ENV === "production") {
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!url) throw Error("Connect a production PostgreSQL database first.");
  const run = (file, ...args) => {
    const result = spawnSync(process.execPath, [file, ...args], {
      env: { ...process.env, DATABASE_URL: url },
      stdio: "inherit",
    });
    if (result.status !== 0) process.exit(result.status ?? 1);
  };
  run("node_modules/prisma/build/index.js", "migrate", "deploy");
  run("node_modules/tsx/dist/cli.mjs", "prisma/seed.ts", "--if-empty");
}
