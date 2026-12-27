import { createApp } from "../dist/app.js";
import { createDb } from "../dist/db.js";

// Keep one connection pool per warm function instance. Express must receive
// the original request stream for MCP, JSON and raw WAV uploads.
export const config = { api: { bodyParser: false } };
export default createApp(createDb());
