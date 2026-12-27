import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, {
  type Response,
  type RequestHandler,
  type ErrorRequestHandler,
} from "express";
import type { PrismaClient } from "../generated/prisma/client.js";
import { authenticate } from "../auth.js";
import { createMcpServer } from "./tools.js";

function failure(
  res: Response,
  status: number,
  message: string,
  code = -32000,
) {
  res
    .status(status)
    .json({ jsonrpc: "2.0", id: null, error: { code, message } });
}

export function mcpEndpoint(db: PrismaClient) {
  const allowedOrigins = new Set(
    (
      process.env.MCP_ALLOWED_ORIGINS ??
      process.env.RENDER_EXTERNAL_URL ??
      (process.env.VERCEL_PROJECT_PRODUCTION_URL
        ? "https://" + process.env.VERCEL_PROJECT_PRODUCTION_URL
        : undefined) ??
      "http://127.0.0.1:3000,http://localhost:3000"
    )
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const authorize: RequestHandler = async (req, res, next) => {
    res.set("Cache-Control", "no-store").vary("Origin");
    const origin = req.get("Origin");
    if (origin !== undefined) {
      if (!allowedOrigins.has(origin))
        return failure(res, 403, "Origin not allowed");
      res.set("Access-Control-Allow-Origin", origin);
      res.set(
        "Access-Control-Expose-Headers",
        "MCP-Protocol-Version, WWW-Authenticate",
      );
      if (req.method === "OPTIONS") {
        res.set("Access-Control-Allow-Methods", "POST");
        res.set(
          "Access-Control-Allow-Headers",
          "Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id, Accept",
        );
        res.sendStatus(204);
        return;
      }
    }
    const session = await authenticate(db, req.get("Authorization"));
    if (!session) {
      res.set("WWW-Authenticate", 'Bearer realm="twiggy"');
      return failure(res, 401, "Valid bearer token required");
    }
    if (req.method !== "POST") {
      res.set("Allow", "POST");
      return failure(res, 405, "Use POST for stateless MCP requests");
    }
    res.locals.mcpUserId = session.userId;
    next();
  };

  const handle: RequestHandler = async (req, res) => {
    const server = createMcpServer(db, res.locals.mcpUserId);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.once("close", () => {
      void server.close().catch(() => console.error("MCP close failed"));
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  };
  const errors: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === "entity.parse.failed")
      return failure(res, 400, "Invalid JSON", -32700);
    if (error.type === "entity.too.large")
      return failure(res, 413, "Request too large");
    console.error("MCP transport failed", error.name);
    failure(res, 500, "Internal server error", -32603);
  };
  return [authorize, express.json({ limit: "64kb" }), handle, errors] as const;
}
