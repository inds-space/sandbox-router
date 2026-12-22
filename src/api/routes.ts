import {
  authenticateRequest,
  oauthProtectedResourceMetadata,
  wwwAuthenticateHeader,
} from "../auth/access.js";
import { handleMcpRequest } from "../mcp/server.js";
import { RouterError, toRouterError } from "../router/errors.js";
import type { SandboxRouterService } from "../router/service.js";
import {
  buildSchemaDocument,
  RpcRequestSchema,
  SERVICE_NAME,
  SERVICE_VERSION,
} from "../schema/index.js";
import { buildOpenApiSpec } from "../schema/openapi.js";
import type { AuthIdentity, Env } from "../types.js";

const SECURITY_HEADERS: Record<string, string> = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Cache-Control": "private, no-store",
};

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  const headers = new Headers(SECURITY_HEADERS);
  headers.set("Content-Type", "application/json; charset=utf-8");
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) headers.set(k, v);
  }
  return new Response(JSON.stringify(body), { status, headers });
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new RouterError(400, "invalid_json", "Expected a JSON object body.");
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof RouterError) throw err;
    throw new RouterError(400, "invalid_json", "Request body is not valid JSON.");
  }
}

function resolveBaseUrl(request: Request, env: Env): string {
  if (env.PUBLIC_BASE_URL?.trim()) {
    return env.PUBLIC_BASE_URL.trim().replace(/\/+$/, "");
  }
  return new URL(request.url).origin;
}

async function handleRestRoute(
  request: Request,
  url: URL,
  service: SandboxRouterService,
  identity: AuthIdentity,
): Promise<Response> {
  const method = request.method.toUpperCase();
  const path = url.pathname.replace(/\/+$/, "") || "/";

  // Unified RPC endpoint (used by CLI & programmatic clients)
  if (path === "/v1/rpc" && method === "POST") {
    const body = await readJsonBody(request);
    const { operation, input } = RpcRequestSchema.parse(body);
    const result = await service.invoke(operation, input, identity);
    return jsonResponse({ ok: true, operation, result });
  }

  // Providers & default config
  if (path === "/v1/providers" && method === "GET") {
    return jsonResponse(await service.invoke("list_providers", {}, identity));
  }

  if (path === "/v1/config/default-provider") {
    if (method === "GET") {
      return jsonResponse(await service.invoke("get_default_provider", {}, identity));
    }
    if (method === "PUT" || method === "POST") {
      const body = await readJsonBody(request);
      return jsonResponse(await service.invoke("set_default_provider", body, identity));
    }
    return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, PUT" });
  }

  // One-shot or targeted exec
  if (path === "/v1/exec" && method === "POST") {
    const body = await readJsonBody(request);
    return jsonResponse(await service.invoke("exec", body, identity));
  }

  // Sandboxes collection
  if (path === "/v1/sandboxes") {
    if (method === "GET") {
      const provider = url.searchParams.get("provider") || undefined;
      const status = url.searchParams.get("status") || undefined;
      const sync = url.searchParams.get("sync") === "true" ? true : undefined;
      const limitRaw = url.searchParams.get("limit");
      const limit = limitRaw ? Number(limitRaw) : undefined;
      return jsonResponse(
        await service.invoke(
          "list_sandboxes",
          {
            ...(provider ? { provider } : {}),
            ...(status ? { status } : {}),
            ...(sync !== undefined ? { sync } : {}),
            ...(limit !== undefined && !Number.isNaN(limit) ? { limit } : {}),
          },
          identity,
        ),
      );
    }
    if (method === "POST") {
      const body = await readJsonBody(request);
      return jsonResponse(await service.invoke("create_sandbox", body, identity), 201);
    }
    return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
  }

  // Single sandbox & sub-resources
  const sandboxMatch = path.match(/^\/v1\/sandboxes\/([^/]+)(?:\/(.*))?$/);
  if (sandboxMatch) {
    const sandbox = decodeURIComponent(sandboxMatch[1]!);
    const sub = sandboxMatch[2] ?? "";

    if (!sub) {
      const provider = url.searchParams.get("provider") || undefined;
      if (method === "GET") {
        return jsonResponse(
          await service.invoke("get_sandbox", { sandbox, ...(provider ? { provider } : {}) }, identity),
        );
      }
      if (method === "DELETE") {
        return jsonResponse(
          await service.invoke("destroy_sandbox", { sandbox, ...(provider ? { provider } : {}) }, identity),
        );
      }
      return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, DELETE" });
    }

    if (method !== "POST") {
      return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
    }

    const body = await readJsonBody(request);
    const withSandbox = { ...body, sandbox };

    switch (sub) {
      case "exec":
        return jsonResponse(await service.invoke("exec", withSandbox, identity));
      case "files/read":
        return jsonResponse(await service.invoke("read_file", withSandbox, identity));
      case "files/write":
        return jsonResponse(await service.invoke("write_file", withSandbox, identity));
      case "files/edit":
        return jsonResponse(await service.invoke("edit_file", withSandbox, identity));
      case "files/remove":
        return jsonResponse(await service.invoke("remove_file", withSandbox, identity));
      case "files/list":
        return jsonResponse(await service.invoke("list_files", withSandbox, identity));
      case "files/search":
        return jsonResponse(await service.invoke("search_files", withSandbox, identity));
      case "preview":
        return jsonResponse(await service.invoke("preview_url", withSandbox, identity));
      case "pause":
        return jsonResponse(await service.invoke("pause_sandbox", withSandbox, identity));
      case "resume":
        return jsonResponse(await service.invoke("resume_sandbox", withSandbox, identity));
      case "snapshot":
        return jsonResponse(await service.invoke("snapshot_sandbox", withSandbox, identity));
    }
  }

  return jsonResponse({ error: "not_found", message: `Unknown route: ${method} ${path}` }, 404);
}

export async function handleRequest(
  request: Request,
  env: Env,
  service: SandboxRouterService,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const baseUrl = resolveBaseUrl(request, env);

  // Unauthenticated discovery & health endpoints (non-sensitive metadata only)
  if (request.method === "GET" && path === "/health") {
    return jsonResponse({ ok: true, service: SERVICE_NAME, version: SERVICE_VERSION });
  }

  if (
    request.method === "GET" &&
    (path === "/.well-known/oauth-protected-resource" ||
      path === "/.well-known/oauth-protected-resource/mcp")
  ) {
    return jsonResponse(oauthProtectedResourceMetadata(baseUrl, env));
  }

  if (request.method === "GET" && path === "/") {
    return jsonResponse({
      service: SERVICE_NAME,
      version: SERVICE_VERSION,
      endpoints: {
        health: `${baseUrl}/health`,
        schema: `${baseUrl}/schema`,
        openapi: `${baseUrl}/openapi.json`,
        api: `${baseUrl}/v1`,
        rpc: `${baseUrl}/v1/rpc`,
        mcp: `${baseUrl}/mcp`,
      },
      auth: "Cloudflare Access (JWT / Service Token / Managed OAuth)",
    });
  }

  if (request.method === "GET" && path === "/schema") {
    return jsonResponse(buildSchemaDocument(baseUrl));
  }

  if (request.method === "GET" && path === "/openapi.json") {
    return jsonResponse(buildOpenApiSpec(baseUrl));
  }

  // Every API and MCP endpoint requires verified Cloudflare Access identity
  const identity = await authenticateRequest(request, env);
  if (!identity) {
    return jsonResponse(
      {
        error: "unauthorized",
        message:
          "Valid Cloudflare Access authentication is required (Cf-Access-Jwt-Assertion, CF-Access Service Token, or Access Managed OAuth Bearer JWT).",
      },
      401,
      { "WWW-Authenticate": wwwAuthenticateHeader(baseUrl) },
    );
  }

  try {
    if (path === "/mcp") {
      return await handleMcpRequest(request, service, identity);
    }
    if (path.startsWith("/v1")) {
      return await handleRestRoute(request, url, service, identity);
    }
    return jsonResponse({ error: "not_found", message: `Unknown route: ${path}` }, 404);
  } catch (err) {
    const rErr = toRouterError(err);
    return jsonResponse(
      {
        error: rErr.code,
        message: rErr.message,
        ...(rErr.details ? { details: rErr.details } : {}),
      },
      rErr.status,
    );
  }
}
