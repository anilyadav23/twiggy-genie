import { createDb } from "./db.js";
import { createApp } from "./app.js";
import { startSimulator } from "./commerce/orders.js";

const db = createDb();
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1";
await db.$connect();
const server = createApp(db).listen(port, host, () =>
  console.log("Twiggy API listening on http://" + host + ":" + port),
);

const stopSimulator = startSimulator(db);
function close() {
  stopSimulator();
  server.close(async () => {
    await db.$disconnect();
  });
}
process.once("SIGTERM", close);
process.once("SIGINT", close);
