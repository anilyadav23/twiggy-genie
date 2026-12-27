import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import type { Request } from "express";
import type { z } from "zod";
import * as schemas from "../mcp/schemas.js";
import type { Emit } from "./protocol.js";

const outputs = {
  search_restaurants: schemas.searchOutput,
  get_menu: schemas.menuOutput,
  add_to_cart: schemas.cartOutput,
  view_cart: schemas.cartOutput,
  preview_order: schemas.previewOutput,
  place_order: schemas.placementOutput,
  track_order: schemas.receipt,
  cancel_order: schemas.receipt,
};
type Name = keyof typeof outputs;
type Result<K extends Name> = z.infer<(typeof outputs)[K]>;
export type Call = <K extends Name>(
  name: K,
  args?: Record<string, unknown>,
) => Promise<Result<K>>;
export class ToolFailure extends Error {}
function summary(data: Result<Name>) {
  if ("restaurants" in data) return data.restaurants.length + " restaurants";
  if ("dishes" in data) return data.dishes.length + " dishes";
  if ("status" in data) return data.status.replaceAll("_", " ").toLowerCase();
  const count = data.items.reduce((n, i) => n + i.quantity, 0);
  return count + (count === 1 ? " item · ₹" : " items · ₹") + data.total;
}

export async function withTools<T>(
  req: Request,
  emit: Emit,
  run: (call: Call) => Promise<T>,
  localServer?: McpServer,
) {
  const client = new Client({ name: "twiggy-genie-web", version: "0.1.0" });
  let index = 0;
  try {
    if (localServer) {
      // A Vercel function has no stable loopback listener. Use an SDK
      // transport pair bound to the same authenticated MCP server.
      const [browser, server] = InMemoryTransport.createLinkedPair();
      await localServer.connect(server);
      await client.connect(browser);
    } else {
      // Never derive the credential destination from a Host or forwarded header.
      const url = new URL("http://127.0.0.1:" + req.socket.localPort + "/mcp");
      await client.connect(
        new StreamableHTTPClientTransport(url, {
          requestInit: {
            headers: { Authorization: req.get("Authorization")! },
            redirect: "error",
          },
        }),
      );
    }
    const call: Call = async <K extends Name>(
      name: K,
      args: Record<string, unknown> = {},
    ) => {
      const trace = { type: "tool" as const, name, index: index++ };
      emit({ ...trace, state: "running", summary: "" });
      try {
        const response = CallToolResultSchema.parse(
          await client.callTool({ name, arguments: args }),
        );
        if (response.isError) {
          let code = "INVALID_REQUEST";
          try {
            const first = response.content[0];
            if (first?.type === "text")
              code = JSON.parse(first.text).code ?? code;
          } catch {}
          throw new ToolFailure(code);
        }
        const data = outputs[name].parse(
          response.structuredContent,
        ) as Result<K>;
        emit({ ...trace, state: "done", summary: summary(data) });
        if (name === "view_cart" || name === "add_to_cart")
          emit({ type: "cart", cart: data as Result<"view_cart"> });
        return data;
      } catch (error) {
        emit({ ...trace, state: "error", summary: "Unable to complete" });
        throw error;
      }
    };
    return await run(call);
  } finally {
    await client.close();
    await localServer?.close();
  }
}
