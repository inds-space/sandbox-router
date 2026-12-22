import {
  OPERATIONS,
  SERVICE_NAME,
  SERVICE_VERSION,
  zodToJsonSchema,
} from "../schema/index.js";
import { toRouterError } from "../router/errors.js";
import type { SandboxRouterService } from "../router/service.js";
import type { AuthIdentity } from "../types.js";

type JsonRpcId = string | number | null;

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: JsonRpcId;
  method?: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const LATEST_PROTOCOL_VERSION = "2025-11-25";
const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2026-07-28",
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);

const MCP_TOOLS = OPERATIONS.map((op) => ({
  name: op.name,
  description: op.description,
  inputSchema: zodToJsonSchema(op.inputSchema),
  annotations: op.annotations,
}));

function rpcResult(id: JsonRpcId, result: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
  };
}

async function handleSingleRpc(
  req: JsonRpcRequest,
  service: SandboxRouterService,
  identity: AuthIdentity,
): Promise<JsonRpcResponse | null> {
  const hasId = req.id !== undefined;
  const id: JsonRpcId = req.id ?? null;

  if (req.jsonrpc !== "2.0" || typeof req.method !== "string") {
    return rpcError(id, -32600, "Invalid JSON-RPC 2.0 request.");
  }

  // Notifications have no id and require no JSON-RPC response body
  if (!hasId && req.method.startsWith("notifications/")) {
    return null;
  }

  switch (req.method) {
    case "initialize": {
      const requested =
        typeof req.params?.protocolVersion === "string"
          ? req.params.protocolVersion
          : LATEST_PROTOCOL_VERSION;
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requested)
        ? requested
        : LATEST_PROTOCOL_VERSION;
      return rpcResult(id, {
        protocolVersion,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: SERVICE_NAME,
          version: SERVICE_VERSION,
        },
        instructions:
          "Unified sandbox router backed by @opencoredev/sandbox-sdk. Use list_providers or get_default_provider to inspect providers, set_default_provider to change the router default, or pass `provider` on create_sandbox/exec to select a specific provider for a request.",
      });
    }

    case "ping":
      return rpcResult(id, {});

    case "tools/list":
      return rpcResult(id, { tools: MCP_TOOLS });

    case "tools/call": {
      const name = typeof req.params?.name === "string" ? req.params.name : "";
      const args =
        req.params?.arguments && typeof req.params.arguments === "object"
          ? req.params.arguments
          : {};
      if (!name) {
        return rpcError(id, -32602, "Missing tool name.");
      }

      try {
        const result = await service.invoke(name, args, identity);
        return rpcResult(id, {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          structuredContent:
            result && typeof result === "object" && !Array.isArray(result)
              ? result
              : { value: result },
          isError: false,
        });
      } catch (err) {
        const rErr = toRouterError(err);
        return rpcResult(id, {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  error: rErr.code,
                  message: rErr.message,
                  ...(rErr.details ? { details: rErr.details } : {}),
                },
                null,
                2,
              ),
            },
          ],
          isError: true,
        });
      }
    }

    default:
      return rpcError(id, -32601, `Method not found: ${req.method}`);
  }
}

export async function handleMcpRequest(
  request: Request,
  service: SandboxRouterService,
  identity: AuthIdentity,
): Promise<Response> {
  if (request.method === "GET" || request.method === "DELETE") {
    return new Response(
      JSON.stringify({
        error: "method_not_allowed",
        message: "Stateless Streamable HTTP MCP server: send JSON-RPC requests via POST /mcp.",
      }),
      {
        status: 405,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          Allow: "POST",
          "Cache-Control": "no-store",
        },
      },
    );
  }

  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(rpcError(null, -32700, "Invalid JSON payload."), {
      status: 400,
      headers: { "Cache-Control": "no-store" },
    });
  }

  if (Array.isArray(body)) {
    if (body.length === 0) {
      return Response.json(rpcError(null, -32600, "Empty batch request."), {
        status: 400,
        headers: { "Cache-Control": "no-store" },
      });
    }
    const responses: JsonRpcResponse[] = [];
    for (const item of body) {
      const res = await handleSingleRpc((item ?? {}) as JsonRpcRequest, service, identity);
      if (res) responses.push(res);
    }
    if (responses.length === 0) {
      return new Response(null, { status: 202, headers: { "Cache-Control": "no-store" } });
    }
    return Response.json(responses, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  const single = await handleSingleRpc((body ?? {}) as JsonRpcRequest, service, identity);
  if (!single) {
    return new Response(null, { status: 202, headers: { "Cache-Control": "no-store" } });
  }
  return Response.json(single, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
