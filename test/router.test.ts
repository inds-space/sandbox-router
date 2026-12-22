import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearJwksCache } from "../src/auth/access.js";
import { createWorkerHandler } from "../src/index.js";
import { resetMemoryProvider } from "../src/providers/registry.js";
import { OPERATIONS } from "../src/schema/index.js";
import { MemoryRouterStore } from "../src/store/d1.js";
import type { Env } from "../src/types.js";

function base64Url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function createSignedJwt(
  privateKey: CryptoKey,
  kid: string,
  payload: Record<string, unknown>,
): Promise<string> {
  const header = base64Url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", kid, typ: "JWT" })));
  const body = base64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    new TextEncoder().encode(`${header}.${body}`),
  );
  return `${header}.${body}.${base64Url(sig)}`;
}

describe("sandbox-router unified API, MCP, schema, and CF Access", () => {
  let store: MemoryRouterStore;
  let env: Env;
  let worker: ReturnType<typeof createWorkerHandler>;

  beforeEach(() => {
    resetMemoryProvider();
    clearJwksCache();
    store = new MemoryRouterStore();
    env = {
      DB: {} as D1Database,
      PUBLIC_BASE_URL: "https://sandbox.router.inds.space",
      DEFAULT_PROVIDER: "memory",
      ENABLE_MEMORY_PROVIDER: "true",
      ALLOW_DEV_AUTH: "true",
      DEV_BEARER_TOKEN: "test-secret",
      ACCESS_TEAM_DOMAIN: "https://internetfirewall.cloudflareaccess.com",
      ACCESS_AUD: "aud-test-123",
      ACCESS_OWNER_EMAIL: "owner@example.com",
    };
    worker = createWorkerHandler(() => store);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const authHeaders = {
    Authorization: "Bearer test-secret",
    "Content-Type": "application/json",
  };

  it("exposes health, schema, OpenAPI, and OAuth metadata without secrets", async () => {
    const health = await worker.fetch(new Request("https://sandbox.router.inds.space/health"), env);
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true, service: "sandbox-router" });

    const schemaRes = await worker.fetch(new Request("https://sandbox.router.inds.space/schema"), env);
    expect(schemaRes.status).toBe(200);
    const schema = (await schemaRes.json()) as { operations: Array<{ name: string }> };
    expect(schema.operations.map((o) => o.name)).toEqual(OPERATIONS.map((o) => o.name));

    const openApiRes = await worker.fetch(new Request("https://sandbox.router.inds.space/openapi.json"), env);
    expect(openApiRes.status).toBe(200);
    const spec = (await openApiRes.json()) as { openapi: string; paths: Record<string, unknown> };
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.paths["/v1/exec"]).toBeDefined();
    expect(spec.paths["/v1/config/default-provider"]).toBeDefined();

    const oauthRes = await worker.fetch(
      new Request("https://sandbox.router.inds.space/.well-known/oauth-protected-resource"),
      env,
    );
    expect(oauthRes.status).toBe(200);
    expect(await oauthRes.json()).toMatchObject({
      resource: "https://sandbox.router.inds.space/mcp",
      authorization_servers: ["https://internetfirewall.cloudflareaccess.com"],
    });
  });

  it("rejects unauthenticated requests to /v1 and /mcp with 401", async () => {
    const apiRes = await worker.fetch(new Request("https://sandbox.router.inds.space/v1/providers"), env);
    expect(apiRes.status).toBe(401);
    expect(apiRes.headers.get("www-authenticate")).toContain("oauth-protected-resource");

    const mcpRes = await worker.fetch(
      new Request("https://sandbox.router.inds.space/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      env,
    );
    expect(mcpRes.status).toBe(401);
  });

  it("verifies RS256 Cloudflare Access JWTs for both owner email and service tokens", async () => {
    const kp = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    );
    const pubJwk = (await crypto.subtle.exportKey("jwk", kp.publicKey)) as JsonWebKey;
    const jwks = { keys: [{ ...pubJwk, kid: "kid-1", alg: "RS256", use: "sig" }] };

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(jwks), { status: 200, headers: { "Content-Type": "application/json" } }),
    );

    const prodEnv: Env = { ...env, ALLOW_DEV_AUTH: "false" };
    const now = Math.floor(Date.now() / 1000);

    // Valid owner human JWT
    const ownerJwt = await createSignedJwt(kp.privateKey, "kid-1", {
      iss: "https://internetfirewall.cloudflareaccess.com",
      aud: ["aud-test-123"],
      sub: "user-1",
      email: "owner@example.com",
      iat: now - 10,
      exp: now + 600,
    });
    const okRes = await worker.fetch(
      new Request("https://sandbox.router.inds.space/v1/config/default-provider", {
        headers: { "Cf-Access-Jwt-Assertion": ownerJwt },
      }),
      prodEnv,
    );
    expect(okRes.status).toBe(200);

    // Valid service token JWT (common_name)
    const svcJwt = await createSignedJwt(kp.privateKey, "kid-1", {
      iss: "https://internetfirewall.cloudflareaccess.com",
      aud: ["aud-test-123"],
      sub: "",
      common_name: "fleet-cli-token.access",
      iat: now - 10,
      exp: now + 600,
    });
    const svcRes = await worker.fetch(
      new Request("https://sandbox.router.inds.space/v1/config/default-provider", {
        headers: { "Cf-Access-Jwt-Assertion": svcJwt },
      }),
      prodEnv,
    );
    expect(svcRes.status).toBe(200);

    // Wrong email rejected
    const badEmailJwt = await createSignedJwt(kp.privateKey, "kid-1", {
      iss: "https://internetfirewall.cloudflareaccess.com",
      aud: ["aud-test-123"],
      sub: "user-2",
      email: "attacker@example.com",
      iat: now - 10,
      exp: now + 600,
    });
    const badRes = await worker.fetch(
      new Request("https://sandbox.router.inds.space/v1/config/default-provider", {
        headers: { "Cf-Access-Jwt-Assertion": badEmailJwt },
      }),
      prodEnv,
    );
    expect(badRes.status).toBe(401);
  });

  it("supports runtime default switching and explicit per-request provider selection across REST, RPC, and MCP", async () => {
    // 1. Change default via REST (force=true for unconfigured freestyle in unit test)
    const setRes = await worker.fetch(
      new Request("https://sandbox.router.inds.space/v1/config/default-provider", {
        method: "PUT",
        headers: authHeaders,
        body: JSON.stringify({ provider: "freestyle", force: true }),
      }),
      env,
    );
    expect(setRes.status).toBe(200);
    expect(await setRes.json()).toMatchObject({ previous: "memory", provider: "freestyle" });

    // 2. Explicit per-request override to `memory` works even while default is `freestyle`
    const execRes = await worker.fetch(
      new Request("https://sandbox.router.inds.space/v1/exec", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ provider: "memory", command: "echo hello-override" }),
      }),
      env,
    );
    expect(execRes.status).toBe(200);
    expect(await execRes.json()).toMatchObject({
      provider: "memory",
      providerSelection: "explicit",
      ephemeral: true,
      ok: true,
      stdout: "hello-override\n",
    });

    // 3. Switch default back to `memory` via MCP tools/call
    const mcpSet = await worker.fetch(
      new Request("https://sandbox.router.inds.space/mcp", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "set_default_provider", arguments: { provider: "memory" } },
        }),
      }),
      env,
    );
    expect(mcpSet.status).toBe(200);
    const mcpBody = (await mcpSet.json()) as {
      result: { isError: boolean; structuredContent: { provider: string } };
    };
    expect(mcpBody.result.isError).toBe(false);
    expect(mcpBody.result.structuredContent.provider).toBe("memory");

    // 4. Verify MCP tools/list matches OPERATIONS schema 1:1
    const listRes = await worker.fetch(
      new Request("https://sandbox.router.inds.space/mcp", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list", params: {} }),
      }),
      env,
    );
    const listBody = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listBody.result.tools.map((t) => t.name)).toEqual(OPERATIONS.map((o) => o.name));
  });

  it("runs full keyed sandbox lifecycle (create, write, read, edit, exec, list, destroy) via unified RPC", async () => {
    const rpc = async (operation: string, input: Record<string, unknown> = {}) => {
      const res = await worker.fetch(
        new Request("https://sandbox.router.inds.space/v1/rpc", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ operation, input }),
        }),
        env,
      );
      expect(res.status).toBe(200);
      return ((await res.json()) as { result: Record<string, unknown> }).result;
    };

    const created = await rpc("create_sandbox", { key: "proj:alpha" });
    expect(created.provider).toBe("memory");
    expect(created.key).toBe("proj:alpha");

    await rpc("write_file", { sandbox: "proj:alpha", path: "hello.txt", content: "hello world\n" });
    const read1 = await rpc("read_file", { sandbox: "proj:alpha", path: "hello.txt" });
    expect(read1.content).toBe("hello world\n");

    await rpc("edit_file", {
      sandbox: "proj:alpha",
      path: "hello.txt",
      find: "world",
      replace: "sandbox-router",
    });

    const exec = await rpc("exec", { sandbox: "proj:alpha", command: "cat hello.txt" });
    expect(exec.ok).toBe(true);
    expect(exec.stdout).toBe("hello sandbox-router\n");

    const listed = await rpc("list_sandboxes", {});
    expect(listed.count).toBe(1);

    const destroyed = await rpc("destroy_sandbox", { sandbox: "proj:alpha" });
    expect(destroyed.destroyed).toBe(true);

    const after = await rpc("list_sandboxes", {});
    expect(after.count).toBe(0);
  });
});
