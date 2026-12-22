#!/usr/bin/env node
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  buildSchemaDocument,
  OPERATION_MAP,
  OPERATIONS,
  PROVIDER_IDS,
  SERVICE_NAME,
  SERVICE_VERSION,
} from "../../src/schema/index.js";
import { buildOpenApiSpec } from "../../src/schema/openapi.js";

interface CliConfig {
  url: string;
  cfAccessClientId?: string;
  cfAccessClientSecret?: string;
  bearerToken?: string;
  defaultProviderOverride?: string;
}

const DEFAULT_URL = "https://sandbox.router.inds.space";

function configPath(): string {
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  const base = xdg || join(homedir(), ".config");
  return join(base, "sandbox-router", "config.json");
}

function loadConfig(): CliConfig {
  const file = configPath();
  let stored: Partial<CliConfig> = {};
  if (existsSync(file)) {
    try {
      stored = JSON.parse(readFileSync(file, "utf8")) as Partial<CliConfig>;
    } catch {
      stored = {};
    }
  }
  return {
    url: (process.env.SANDBOX_ROUTER_URL || stored.url || DEFAULT_URL).replace(/\/+$/, ""),
    cfAccessClientId: process.env.SANDBOX_ROUTER_CF_CLIENT_ID || process.env.CF_ACCESS_CLIENT_ID || stored.cfAccessClientId,
    cfAccessClientSecret: process.env.SANDBOX_ROUTER_CF_CLIENT_SECRET || process.env.CF_ACCESS_CLIENT_SECRET || stored.cfAccessClientSecret,
    bearerToken: process.env.SANDBOX_ROUTER_TOKEN || stored.bearerToken,
    defaultProviderOverride: process.env.SANDBOX_ROUTER_PROVIDER || stored.defaultProviderOverride,
  };
}

function saveConfig(cfg: CliConfig): void {
  const file = configPath();
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // Ignore on platforms without POSIX chmod
  }
}

function buildAuthHeaders(cfg: CliConfig): Record<string, string> {
  const headers: Record<string, string> = {};
  if (cfg.cfAccessClientId && cfg.cfAccessClientSecret) {
    headers["CF-Access-Client-Id"] = cfg.cfAccessClientId;
    headers["CF-Access-Client-Secret"] = cfg.cfAccessClientSecret;
  }
  if (cfg.bearerToken) {
    headers["Authorization"] = `Bearer ${cfg.bearerToken}`;
  }
  if (!headers["CF-Access-Client-Id"] && !headers["Authorization"]) {
    // Optional fallback: try cloudflared access token if already logged in
    try {
      const bin = process.env.T3CODE_CLOUDFLARED_PATH || "cloudflared";
      const token = execFileSync(bin, ["access", "token", `-app=${cfg.url}`], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 4000,
      }).trim();
      if (token) headers["Cf-Access-Jwt-Assertion"] = token;
    } catch {
      // No cached cloudflared token
    }
  }
  return headers;
}

async function callRpc(
  cfg: CliConfig,
  operation: string,
  input: Record<string, unknown>,
): Promise<unknown> {
  const spec = OPERATION_MAP.get(operation);
  if (!spec) {
    throw new Error(`Unknown operation: ${operation}`);
  }
  // Client-side validation using the exact same shared schema
  const validated = spec.inputSchema.parse(input);

  const res = await fetch(`${cfg.url}/v1/rpc`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeaders(cfg),
    },
    body: JSON.stringify({ operation, input: validated }),
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  }

  if (!res.ok) {
    const code = typeof parsed.error === "string" ? parsed.error : `http_${res.status}`;
    const msg = typeof parsed.message === "string" ? parsed.message : text.slice(0, 300);
    throw new Error(`${code}: ${msg}`);
  }

  return parsed.result;
}

interface ParsedArgs {
  positional: string[];
  flags: Record<string, string | boolean | string[]>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean | string[]> = {};
  let afterDoubleDash = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (afterDoubleDash) {
      positional.push(arg);
      continue;
    }
    if (arg === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        const key = arg.slice(2, eq);
        const val = arg.slice(eq + 1);
        appendFlag(flags, key, val);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--") && !isBooleanFlag(key)) {
          appendFlag(flags, key, next);
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg === "-p" && argv[i + 1]) {
      appendFlag(flags, "provider", argv[++i]!);
    } else if (arg === "-s" && argv[i + 1]) {
      appendFlag(flags, "sandbox", argv[++i]!);
    } else if (arg === "-h") {
      flags.help = true;
    } else {
      positional.push(arg);
    }
  }

  return { positional, flags };
}

function isBooleanFlag(key: string): boolean {
  return [
    "json",
    "help",
    "version",
    "force",
    "sync",
    "recursive",
    "base64",
    "openapi",
    "local",
  ].includes(key);
}

function appendFlag(
  flags: Record<string, string | boolean | string[]>,
  key: string,
  val: string,
): void {
  const existing = flags[key];
  if (existing === undefined) {
    flags[key] = val;
  } else if (Array.isArray(existing)) {
    existing.push(val);
  } else {
    flags[key] = [String(existing), val];
  }
}

function flagStr(flags: ParsedArgs["flags"], key: string): string | undefined {
  const v = flags[key];
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v[v.length - 1];
  return undefined;
}

function flagList(flags: ParsedArgs["flags"], key: string): string[] {
  const v = flags[key];
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v;
  return [];
}

function parseKvList(items: string[]): Record<string, string> | undefined {
  if (items.length === 0) return undefined;
  const out: Record<string, string> = {};
  for (const item of items) {
    const idx = item.indexOf("=");
    if (idx <= 0) throw new Error(`Expected KEY=VALUE, got: ${item}`);
    out[item.slice(0, idx)] = item.slice(idx + 1);
  }
  return out;
}

function printHelp(): void {
  console.log(`${SERVICE_NAME} v${SERVICE_VERSION} — unified sandbox router CLI

Usage:
  sandbox-router <command> [options]

Setup & Inspection:
  setup     --url <url> [--cf-client-id <id>] [--cf-client-secret <sec>] [--token <tok>]
  doctor    [--json]                     Check health, Cloudflare Access auth, and MCP
  schema    [--openapi] [--local]        Print the unified schema or OpenAPI spec
  providers [--json]                     List providers, status, capabilities, and default
  default   [get | set <provider> [--force]] [--json]

Sandboxes & Execution:
  create    [--provider <p>] [--key <k>] [--from <snap>] [--size small|medium|large]
            [--env K=V] [--label K=V] [--port N] [--json]
  list      [--provider <p>] [--status <s>] [--sync] [--json]
  get       <sandbox> [--provider <p>] [--json]
  destroy   <sandbox> [--provider <p>] [--json]
  exec      [--sandbox <id|key>] [--provider <p>] [--cwd <dir>] [--env K=V]
            [--timeout <ms>] [--from <snap>] [--json] [--] <command...>

Files & Lifecycle:
  read      <sandbox> <path> [--provider <p>] [--base64] [--json]
  write     <sandbox> <path> (--content <text> | --file <local>) [--provider <p>] [--json]
  edit      <sandbox> <path> --find <old> --replace <new> [--provider <p>] [--json]
  rm        <sandbox> <path> [--recursive] [--provider <p>] [--json]
  ls        <sandbox> [path] [--recursive] [--glob <pattern>] [--provider <p>] [--json]
  search    <sandbox> <query> [path] [--glob <pattern>] [--provider <p>] [--json]
  preview   <sandbox> <port> [--path <p>] [--wait <ms>] [--provider <p>] [--json]
  pause     <sandbox> [--provider <p>] [--json]
  resume    <sandbox> [--provider <p>] [--json]
  snapshot  <sandbox> [--provider <p>] [--json]
  rpc       <operation> [json-input]

Providers: ${PROVIDER_IDS.join(", ")}
Config file: ${configPath()}`);
}

function printOut(data: unknown, asJson: boolean): void {
  if (asJson) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  console.log(JSON.stringify(data, null, 2));
}

async function main(): Promise<void> {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const cmd = positional[0];
  const asJson = Boolean(flags.json);

  if (flags.version) {
    console.log(SERVICE_VERSION);
    return;
  }
  if (!cmd || cmd === "help" || flags.help) {
    printHelp();
    return;
  }

  const cfg = loadConfig();
  const explicitUrl = flagStr(flags, "url");
  if (explicitUrl) cfg.url = explicitUrl.replace(/\/+$/, "");

  const explicitProvider = flagStr(flags, "provider") || cfg.defaultProviderOverride;

  if (cmd === "setup") {
    const next: CliConfig = {
      url: (flagStr(flags, "url") || cfg.url || DEFAULT_URL).replace(/\/+$/, ""),
      ...(flagStr(flags, "cf-client-id") || cfg.cfAccessClientId
        ? { cfAccessClientId: flagStr(flags, "cf-client-id") || cfg.cfAccessClientId }
        : {}),
      ...(flagStr(flags, "cf-client-secret") || cfg.cfAccessClientSecret
        ? { cfAccessClientSecret: flagStr(flags, "cf-client-secret") || cfg.cfAccessClientSecret }
        : {}),
      ...(flagStr(flags, "token") || cfg.bearerToken
        ? { bearerToken: flagStr(flags, "token") || cfg.bearerToken }
        : {}),
    };
    saveConfig(next);
    const out = {
      saved: true,
      configPath: configPath(),
      url: next.url,
      mcpUrl: `${next.url}/mcp`,
      authConfigured: Boolean(
        (next.cfAccessClientId && next.cfAccessClientSecret) || next.bearerToken,
      ),
    };
    printOut(out, asJson);
    return;
  }

  if (cmd === "schema") {
    if (flags.local) {
      const doc = flags.openapi ? buildOpenApiSpec(cfg.url) : buildSchemaDocument(cfg.url);
      console.log(JSON.stringify(doc, null, 2));
      return;
    }
    const endpoint = flags.openapi ? `${cfg.url}/openapi.json` : `${cfg.url}/schema`;
    const res = await fetch(endpoint, { headers: buildAuthHeaders(cfg) });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${endpoint}`);
    console.log(JSON.stringify(await res.json(), null, 2));
    return;
  }

  if (cmd === "doctor") {
    const headers = buildAuthHeaders(cfg);
    const healthRes = await fetch(`${cfg.url}/health`, { headers });
    const healthOk = healthRes.ok;

    let apiOk = false;
    let defaultProvider: string | null = null;
    let configuredProviders: string[] = [];
    let apiError: string | null = null;

    try {
      const data = (await callRpc(cfg, "list_providers", {})) as {
        defaultProvider: string;
        providers: Array<{ id: string; configured: boolean }>;
      };
      apiOk = true;
      defaultProvider = data.defaultProvider;
      configuredProviders = data.providers.filter((p) => p.configured).map((p) => p.id);
    } catch (err) {
      apiError = err instanceof Error ? err.message : String(err);
    }

    let mcpOk = false;
    let mcpTools = 0;
    try {
      const mcpRes = await fetch(`${cfg.url}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      if (mcpRes.ok) {
        const payload = (await mcpRes.json()) as { result?: { tools?: unknown[] } };
        mcpOk = Array.isArray(payload.result?.tools);
        mcpTools = payload.result?.tools?.length ?? 0;
      }
    } catch {
      mcpOk = false;
    }

    const report = {
      ok: healthOk && apiOk && mcpOk,
      url: cfg.url,
      configPath: configPath(),
      health: healthOk,
      api: apiOk,
      mcp: mcpOk,
      mcpToolCount: mcpTools,
      defaultProvider,
      configuredProviders,
      ...(apiError ? { apiError } : {}),
    };
    printOut(report, asJson);
    if (!report.ok) process.exit(1);
    return;
  }

  if (cmd === "providers") {
    const res = await callRpc(cfg, "list_providers", {});
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    const data = res as {
      defaultProvider: string;
      providers: Array<{ id: string; configured: boolean; isDefault: boolean; capabilities: string[] }>;
    };
    console.log(`Default provider: ${data.defaultProvider}\n`);
    for (const p of data.providers) {
      const mark = p.isDefault ? "*" : " ";
      const status = p.configured ? "configured" : "unconfigured";
      const caps = p.capabilities.length ? ` [${p.capabilities.join(", ")}]` : "";
      console.log(`${mark} ${p.id.padEnd(12)} ${status.padEnd(13)}${caps}`);
    }
    return;
  }

  if (cmd === "default") {
    const sub = positional[1] || "get";
    if (sub === "get") {
      const res = await callRpc(cfg, "get_default_provider", {});
      printOut(res, asJson);
      return;
    }
    if (sub === "set") {
      const provider = positional[2];
      if (!provider) throw new Error("Usage: sandbox-router default set <provider> [--force]");
      const res = await callRpc(cfg, "set_default_provider", {
        provider,
        ...(flags.force ? { force: true } : {}),
      });
      printOut(res, asJson);
      return;
    }
    // Convenience shorthand: `sandbox-router default agent37`
    if ((PROVIDER_IDS as readonly string[]).includes(sub)) {
      const res = await callRpc(cfg, "set_default_provider", {
        provider: sub,
        ...(flags.force ? { force: true } : {}),
      });
      printOut(res, asJson);
      return;
    }
    throw new Error(`Unknown default subcommand '${sub}'. Use 'get' or 'set <provider>'.`);
  }

  if (cmd === "create") {
    const ports = flagList(flags, "port").map((p) => Number(p));
    const input: Record<string, unknown> = {
      ...(explicitProvider ? { provider: explicitProvider } : {}),
      ...(flagStr(flags, "key") ? { key: flagStr(flags, "key") } : {}),
      ...(flagStr(flags, "from") ? { from: flagStr(flags, "from") } : {}),
      ...(flagStr(flags, "size") ? { size: flagStr(flags, "size") } : {}),
      ...(ports.length ? { ports } : {}),
      ...(parseKvList(flagList(flags, "env")) ? { env: parseKvList(flagList(flags, "env")) } : {}),
      ...(parseKvList(flagList(flags, "label")) ? { labels: parseKvList(flagList(flags, "label")) } : {}),
    };
    const res = await callRpc(cfg, "create_sandbox", input);
    printOut(res, asJson);
    return;
  }

  if (cmd === "list") {
    const res = await callRpc(cfg, "list_sandboxes", {
      ...(flagStr(flags, "provider") ? { provider: flagStr(flags, "provider") } : {}),
      ...(flagStr(flags, "status") ? { status: flagStr(flags, "status") } : {}),
      ...(flags.sync ? { sync: true } : {}),
    });
    printOut(res, asJson);
    return;
  }

  if (cmd === "get") {
    const sandbox = positional[1];
    if (!sandbox) throw new Error("Usage: sandbox-router get <sandbox> [--provider <p>]");
    const res = await callRpc(cfg, "get_sandbox", {
      sandbox,
      ...(flagStr(flags, "provider") ? { provider: flagStr(flags, "provider") } : {}),
    });
    printOut(res, asJson);
    return;
  }

  if (cmd === "destroy") {
    const sandbox = positional[1];
    if (!sandbox) throw new Error("Usage: sandbox-router destroy <sandbox> [--provider <p>]");
    const res = await callRpc(cfg, "destroy_sandbox", {
      sandbox,
      ...(flagStr(flags, "provider") ? { provider: flagStr(flags, "provider") } : {}),
    });
    printOut(res, asJson);
    return;
  }

  if (cmd === "exec") {
    const command = positional.slice(1).join(" ").trim();
    if (!command) throw new Error("Usage: sandbox-router exec [--sandbox <id>] [--provider <p>] -- <command>");
    const sandbox = flagStr(flags, "sandbox");
    const timeoutStr = flagStr(flags, "timeout");
    const res = (await callRpc(cfg, "exec", {
      command,
      ...(sandbox ? { sandbox } : {}),
      ...(explicitProvider ? { provider: explicitProvider } : {}),
      ...(flagStr(flags, "cwd") ? { cwd: flagStr(flags, "cwd") } : {}),
      ...(flagStr(flags, "from") ? { from: flagStr(flags, "from") } : {}),
      ...(timeoutStr ? { timeoutMs: Number(timeoutStr) } : {}),
      ...(parseKvList(flagList(flags, "env")) ? { env: parseKvList(flagList(flags, "env")) } : {}),
    })) as { ok: boolean; exitCode: number | null; stdout: string; stderr: string };

    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      if (res.stdout) process.stdout.write(res.stdout);
      if (res.stderr) process.stderr.write(res.stderr);
    }
    if (!res.ok) process.exit(res.exitCode ?? 1);
    return;
  }

  if (cmd === "read") {
    const [, sandbox, path] = positional;
    if (!sandbox || !path) throw new Error("Usage: sandbox-router read <sandbox> <path>");
    const res = (await callRpc(cfg, "read_file", {
      sandbox,
      path,
      ...(flags.base64 ? { encoding: "base64" } : {}),
      ...(flagStr(flags, "provider") ? { provider: flagStr(flags, "provider") } : {}),
    })) as { content: string };
    if (asJson) console.log(JSON.stringify(res, null, 2));
    else process.stdout.write(res.content);
    return;
  }

  if (cmd === "write") {
    const [, sandbox, path] = positional;
    if (!sandbox || !path) throw new Error("Usage: sandbox-router write <sandbox> <path> (--content <str> | --file <local>)");
    const localFile = flagStr(flags, "file");
    const contentFlag = flagStr(flags, "content");
    let content: string;
    let encoding: "utf8" | "base64" = "utf8";
    if (localFile) {
      content = readFileSync(localFile).toString("base64");
      encoding = "base64";
    } else if (contentFlag !== undefined) {
      content = contentFlag;
    } else {
      content = readFileSync(0, "utf8");
    }
    const res = await callRpc(cfg, "write_file", {
      sandbox,
      path,
      content,
      encoding,
      ...(flagStr(flags, "provider") ? { provider: flagStr(flags, "provider") } : {}),
    });
    printOut(res, asJson);
    return;
  }

  if (cmd === "edit") {
    const [, sandbox, path] = positional;
    const find = flagStr(flags, "find");
    const replace = flagStr(flags, "replace");
    if (!sandbox || !path || find === undefined || replace === undefined) {
      throw new Error("Usage: sandbox-router edit <sandbox> <path> --find <old> --replace <new>");
    }
    const res = await callRpc(cfg, "edit_file", {
      sandbox,
      path,
      find,
      replace,
      ...(flagStr(flags, "provider") ? { provider: flagStr(flags, "provider") } : {}),
    });
    printOut(res, asJson);
    return;
  }

  if (cmd === "rm") {
    const [, sandbox, path] = positional;
    if (!sandbox || !path) throw new Error("Usage: sandbox-router rm <sandbox> <path> [--recursive]");
    const res = await callRpc(cfg, "remove_file", {
      sandbox,
      path,
      ...(flags.recursive ? { recursive: true } : {}),
      ...(flagStr(flags, "provider") ? { provider: flagStr(flags, "provider") } : {}),
    });
    printOut(res, asJson);
    return;
  }

  if (cmd === "ls") {
    const [, sandbox, path] = positional;
    if (!sandbox) throw new Error("Usage: sandbox-router ls <sandbox> [path]");
    const res = await callRpc(cfg, "list_files", {
      sandbox,
      ...(path ? { path } : {}),
      ...(flags.recursive ? { recursive: true } : {}),
      ...(flagStr(flags, "glob") ? { glob: flagStr(flags, "glob") } : {}),
      ...(flagStr(flags, "provider") ? { provider: flagStr(flags, "provider") } : {}),
    });
    printOut(res, asJson);
    return;
  }

  if (cmd === "search") {
    const [, sandbox, query, path] = positional;
    if (!sandbox || !query) throw new Error("Usage: sandbox-router search <sandbox> <query> [path]");
    const res = await callRpc(cfg, "search_files", {
      sandbox,
      query,
      ...(path ? { path } : {}),
      ...(flagStr(flags, "glob") ? { glob: flagStr(flags, "glob") } : {}),
      ...(flagStr(flags, "provider") ? { provider: flagStr(flags, "provider") } : {}),
    });
    printOut(res, asJson);
    return;
  }

  if (cmd === "preview") {
    const [, sandbox, portStr] = positional;
    if (!sandbox || !portStr) throw new Error("Usage: sandbox-router preview <sandbox> <port>");
    const waitStr = flagStr(flags, "wait");
    const res = await callRpc(cfg, "preview_url", {
      sandbox,
      port: Number(portStr),
      ...(flagStr(flags, "path") ? { path: flagStr(flags, "path") } : {}),
      ...(waitStr ? { waitMs: Number(waitStr) } : {}),
      ...(flagStr(flags, "provider") ? { provider: flagStr(flags, "provider") } : {}),
    });
    printOut(res, asJson);
    return;
  }

  if (cmd === "pause" || cmd === "resume" || cmd === "snapshot") {
    const sandbox = positional[1];
    if (!sandbox) throw new Error(`Usage: sandbox-router ${cmd} <sandbox>`);
    const res = await callRpc(cfg, `${cmd}_sandbox`, {
      sandbox,
      ...(flagStr(flags, "provider") ? { provider: flagStr(flags, "provider") } : {}),
    });
    printOut(res, asJson);
    return;
  }

  if (cmd === "rpc") {
    const op = positional[1];
    if (!op) {
      throw new Error(`Usage: sandbox-router rpc <operation> [json]\nOperations: ${OPERATIONS.map((o) => o.name).join(", ")}`);
    }
    const raw = positional[2] ? (JSON.parse(positional[2]) as Record<string, unknown>) : {};
    const res = await callRpc(cfg, op, raw);
    printOut(res, true);
    return;
  }

  throw new Error(`Unknown command: ${cmd}. Run 'sandbox-router --help'.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
