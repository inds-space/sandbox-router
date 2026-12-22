import { z } from "zod";

export const SERVICE_NAME = "sandbox-router";
export const SERVICE_VERSION = "0.1.0";

export const PROVIDER_IDS = [
  "freestyle",
  "agent37",
  "e2b",
  "daytona",
  "boat",
  "superserve",
  "instabox",
  "maritime",
  "styne",
  "buddy",
  "sandboxer",
  "memory",
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

export const ProviderIdSchema = z
  .enum(PROVIDER_IDS)
  .describe("Sandbox provider identifier from @opencoredev/sandbox-sdk.");

const LabelsSchema = z
  .record(z.string(), z.string())
  .describe("Key-value labels attached to the sandbox.");

const EnvMapSchema = z
  .record(z.string(), z.string())
  .describe("Environment variables passed into the sandbox or command.");

const SandboxSizeSchema = z
  .union([
    z.enum(["small", "medium", "large"]),
    z.object({
      cpu: z.number().positive().describe("Number of vCPUs."),
      memoryMb: z.number().int().positive().describe("Memory in MiB."),
      diskGb: z.number().positive().optional().describe("Disk size in GiB."),
    }),
  ])
  .describe("Sandbox compute size preset or explicit CPU/RAM/disk spec.");

const NetworkPolicySchema = z
  .union([
    z.enum(["all", "none"]),
    z.object({
      allow: z.array(z.string()).describe("Allowed outbound hostnames or CIDRs."),
    }),
  ])
  .describe("Outbound network policy (provider capability dependent).");

export const ListProvidersInput = z.object({});

export const GetDefaultProviderInput = z.object({});

export const SetDefaultProviderInput = z.object({
  provider: ProviderIdSchema.describe("Provider to set as the new router default."),
  force: z
    .boolean()
    .optional()
    .describe("Allow setting a provider even if its credentials are not currently configured."),
});

export const CreateSandboxInput = z.object({
  provider: ProviderIdSchema.optional().describe(
    "Explicit provider for this sandbox. Omit to use the router's current default provider.",
  ),
  key: z
    .string()
    .min(1)
    .max(128)
    .optional()
    .describe("Stable key to reuse or reconnect to this sandbox across requests."),
  from: z
    .string()
    .min(1)
    .optional()
    .describe("Snapshot or template identifier to boot from (provider-specific)."),
  size: SandboxSizeSchema.optional(),
  env: EnvMapSchema.optional(),
  labels: LabelsSchema.optional(),
  network: NetworkPolicySchema.optional(),
  ports: z.array(z.number().int().min(1).max(65535)).optional().describe("Ports to expose."),
  idleTimeoutMs: z.number().int().positive().optional().describe("Idle timeout in milliseconds."),
  timeoutMs: z.number().int().positive().optional().describe("Max sandbox lifetime in milliseconds."),
});

export const ListSandboxesInput = z.object({
  provider: ProviderIdSchema.optional().describe("Filter sandboxes by provider."),
  status: z
    .enum(["running", "paused", "stopped", "destroyed", "all"])
    .optional()
    .describe("Filter by sandbox status (defaults to non-destroyed)."),
  sync: z
    .boolean()
    .optional()
    .describe("Also query the live provider API to include sandboxes not created through this router."),
  limit: z.number().int().min(1).max(500).optional().describe("Maximum rows to return (default 100)."),
});

export const GetSandboxInput = z.object({
  sandbox: z.string().min(1).describe("Router sandbox ID, key, or provider sandbox ID."),
  provider: ProviderIdSchema.optional().describe(
    "Explicit provider if looking up a raw provider sandbox ID not yet tracked in router state.",
  ),
});

export const DestroySandboxInput = z.object({
  sandbox: z.string().min(1).describe("Router sandbox ID, key, or provider sandbox ID to destroy."),
  provider: ProviderIdSchema.optional().describe(
    "Explicit provider if destroying a raw provider sandbox ID.",
  ),
});

export const ExecInput = z.object({
  command: z.string().min(1).describe("Shell command to execute."),
  sandbox: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Existing sandbox ID or key. If omitted, creates an ephemeral sandbox on the selected/default provider, runs the command, and destroys it.",
    ),
  provider: ProviderIdSchema.optional().describe(
    "Explicit provider override for this request (overrides the default provider).",
  ),
  cwd: z.string().optional().describe("Working directory inside the sandbox (default /workspace)."),
  env: EnvMapSchema.optional(),
  stdin: z.string().optional().describe("UTF-8 text piped to stdin."),
  timeoutMs: z
    .number()
    .int()
    .min(1000)
    .max(600_000)
    .optional()
    .describe("Command timeout in milliseconds (default 120000)."),
  maxOutputBytes: z
    .number()
    .int()
    .min(1024)
    .max(5_242_880)
    .optional()
    .describe("Max captured bytes per output stream (default 1048576)."),
  from: z
    .string()
    .optional()
    .describe("Optional template/snapshot when running an ephemeral one-shot exec."),
  size: SandboxSizeSchema.optional(),
});

export const ReadFileInput = z.object({
  sandbox: z.string().min(1).describe("Sandbox ID or key."),
  path: z.string().min(1).describe("File path inside the sandbox."),
  provider: ProviderIdSchema.optional(),
  encoding: z.enum(["utf8", "base64"]).optional().describe("Output encoding (default utf8)."),
});

export const WriteFileInput = z.object({
  sandbox: z.string().min(1).describe("Sandbox ID or key."),
  path: z.string().min(1).describe("File path inside the sandbox."),
  content: z.string().describe("File content (UTF-8 text or base64 when encoding=base64)."),
  provider: ProviderIdSchema.optional(),
  encoding: z.enum(["utf8", "base64"]).optional().describe("Input encoding (default utf8)."),
  mode: z.number().int().min(0).max(0o7777).optional().describe("Optional POSIX file mode."),
});

export const EditFileInput = z.object({
  sandbox: z.string().min(1).describe("Sandbox ID or key."),
  path: z.string().min(1).describe("File path inside the sandbox."),
  find: z.string().min(1).describe("Exact text to find."),
  replace: z.string().describe("Replacement text."),
  provider: ProviderIdSchema.optional(),
});

export const RemoveFileInput = z.object({
  sandbox: z.string().min(1).describe("Sandbox ID or key."),
  path: z.string().min(1).describe("Path to remove inside the sandbox."),
  recursive: z.boolean().optional().describe("Remove directories recursively."),
  provider: ProviderIdSchema.optional(),
});

export const ListFilesInput = z.object({
  sandbox: z.string().min(1).describe("Sandbox ID or key."),
  path: z.string().optional().describe("Directory path (default /workspace)."),
  recursive: z.boolean().optional(),
  glob: z.string().optional(),
  provider: ProviderIdSchema.optional(),
});

export const SearchFilesInput = z.object({
  sandbox: z.string().min(1).describe("Sandbox ID or key."),
  query: z.string().min(1).describe("Text pattern to search for."),
  path: z.string().optional().describe("Root path to search."),
  glob: z.string().optional(),
  maxMatches: z.number().int().min(1).max(1000).optional(),
  provider: ProviderIdSchema.optional(),
});

export const PreviewUrlInput = z.object({
  sandbox: z.string().min(1).describe("Sandbox ID or key."),
  port: z.number().int().min(1).max(65535).describe("TCP port inside the sandbox."),
  path: z.string().optional().describe("Optional URL path suffix."),
  waitMs: z.number().int().min(0).max(60_000).optional().describe("Wait for 2xx readiness up to ms."),
  provider: ProviderIdSchema.optional(),
});

export const PauseSandboxInput = z.object({
  sandbox: z.string().min(1).describe("Sandbox ID or key."),
  provider: ProviderIdSchema.optional(),
});

export const ResumeSandboxInput = z.object({
  sandbox: z.string().min(1).describe("Sandbox ID or key."),
  provider: ProviderIdSchema.optional(),
});

export const SnapshotSandboxInput = z.object({
  sandbox: z.string().min(1).describe("Sandbox ID or key."),
  expiresInMs: z.number().int().min(0).optional().describe("Snapshot expiry in ms (0 = keep)."),
  provider: ProviderIdSchema.optional(),
});

export interface OperationSpec<T extends z.ZodTypeAny = z.ZodTypeAny> {
  readonly name: string;
  readonly method: "GET" | "POST" | "PUT" | "DELETE";
  readonly path: string;
  readonly summary: string;
  readonly description: string;
  readonly inputSchema: T;
  readonly annotations: {
    readonly readOnlyHint?: boolean;
    readonly destructiveHint?: boolean;
    readonly idempotentHint?: boolean;
  };
}

export const OPERATIONS = [
  {
    name: "list_providers",
    method: "GET",
    path: "/v1/providers",
    summary: "List sandbox providers",
    description:
      "List all supported @opencoredev/sandbox-sdk providers, whether their credentials are configured, their capabilities, and which provider is the current default.",
    inputSchema: ListProvidersInput,
    annotations: { readOnlyHint: true, idempotentHint: true },
  },
  {
    name: "get_default_provider",
    method: "GET",
    path: "/v1/config/default-provider",
    summary: "Get default provider",
    description: "Return the router's active default sandbox provider.",
    inputSchema: GetDefaultProviderInput,
    annotations: { readOnlyHint: true, idempotentHint: true },
  },
  {
    name: "set_default_provider",
    method: "PUT",
    path: "/v1/config/default-provider",
    summary: "Set default provider",
    description:
      "Change the router's active default sandbox provider at runtime across API, MCP, and CLI.",
    inputSchema: SetDefaultProviderInput,
    annotations: { idempotentHint: true },
  },
  {
    name: "create_sandbox",
    method: "POST",
    path: "/v1/sandboxes",
    summary: "Create or reuse a sandbox",
    description:
      "Create a sandbox on the requested provider (or the current default provider). Supplying `key` reconnects to an existing sandbox with that key.",
    inputSchema: CreateSandboxInput,
    annotations: {},
  },
  {
    name: "list_sandboxes",
    method: "GET",
    path: "/v1/sandboxes",
    summary: "List sandboxes",
    description:
      "List sandboxes tracked by the router, optionally filtered by provider or synced from a live provider.",
    inputSchema: ListSandboxesInput,
    annotations: { readOnlyHint: true, idempotentHint: true },
  },
  {
    name: "get_sandbox",
    method: "GET",
    path: "/v1/sandboxes/{sandbox}",
    summary: "Get sandbox details",
    description: "Inspect a tracked sandbox by router ID, key, or provider sandbox ID.",
    inputSchema: GetSandboxInput,
    annotations: { readOnlyHint: true, idempotentHint: true },
  },
  {
    name: "destroy_sandbox",
    method: "DELETE",
    path: "/v1/sandboxes/{sandbox}",
    summary: "Destroy a sandbox",
    description: "Permanently destroy a sandbox on its owning provider and remove its key binding.",
    inputSchema: DestroySandboxInput,
    annotations: { destructiveHint: true, idempotentHint: true },
  },
  {
    name: "exec",
    method: "POST",
    path: "/v1/exec",
    summary: "Execute a command in a sandbox",
    description:
      "Run a shell command in an existing sandbox (by ID or key) or in an ephemeral one-shot sandbox on an explicit or default provider.",
    inputSchema: ExecInput,
    annotations: {},
  },
  {
    name: "read_file",
    method: "POST",
    path: "/v1/sandboxes/{sandbox}/files/read",
    summary: "Read a sandbox file",
    description: "Read a file from a sandbox as UTF-8 text or base64 bytes.",
    inputSchema: ReadFileInput,
    annotations: { readOnlyHint: true, idempotentHint: true },
  },
  {
    name: "write_file",
    method: "POST",
    path: "/v1/sandboxes/{sandbox}/files/write",
    summary: "Write a sandbox file",
    description: "Create or overwrite a file inside a sandbox.",
    inputSchema: WriteFileInput,
    annotations: { idempotentHint: true },
  },
  {
    name: "edit_file",
    method: "POST",
    path: "/v1/sandboxes/{sandbox}/files/edit",
    summary: "Edit a sandbox file",
    description: "Replace exact text inside a file in a sandbox.",
    inputSchema: EditFileInput,
    annotations: {},
  },
  {
    name: "remove_file",
    method: "POST",
    path: "/v1/sandboxes/{sandbox}/files/remove",
    summary: "Remove a sandbox file",
    description: "Delete a file or directory inside a sandbox.",
    inputSchema: RemoveFileInput,
    annotations: { destructiveHint: true },
  },
  {
    name: "list_files",
    method: "POST",
    path: "/v1/sandboxes/{sandbox}/files/list",
    summary: "List sandbox files",
    description: "List files and directories inside a sandbox path.",
    inputSchema: ListFilesInput,
    annotations: { readOnlyHint: true, idempotentHint: true },
  },
  {
    name: "search_files",
    method: "POST",
    path: "/v1/sandboxes/{sandbox}/files/search",
    summary: "Search sandbox files",
    description: "Search file contents inside a sandbox.",
    inputSchema: SearchFilesInput,
    annotations: { readOnlyHint: true, idempotentHint: true },
  },
  {
    name: "preview_url",
    method: "POST",
    path: "/v1/sandboxes/{sandbox}/preview",
    summary: "Get sandbox preview URL",
    description: "Get a preview URL (and any required access headers) for a port in the sandbox.",
    inputSchema: PreviewUrlInput,
    annotations: { readOnlyHint: true },
  },
  {
    name: "pause_sandbox",
    method: "POST",
    path: "/v1/sandboxes/{sandbox}/pause",
    summary: "Pause a sandbox",
    description: "Pause a running sandbox if its provider supports the pause capability.",
    inputSchema: PauseSandboxInput,
    annotations: { idempotentHint: true },
  },
  {
    name: "resume_sandbox",
    method: "POST",
    path: "/v1/sandboxes/{sandbox}/resume",
    summary: "Resume a sandbox",
    description: "Resume a paused sandbox if its provider supports the pause capability.",
    inputSchema: ResumeSandboxInput,
    annotations: { idempotentHint: true },
  },
  {
    name: "snapshot_sandbox",
    method: "POST",
    path: "/v1/sandboxes/{sandbox}/snapshot",
    summary: "Snapshot a sandbox",
    description: "Create a snapshot of a sandbox if its provider supports the snapshot capability.",
    inputSchema: SnapshotSandboxInput,
    annotations: {},
  },
] as const satisfies readonly OperationSpec[];

export type OperationName = (typeof OPERATIONS)[number]["name"];

export const OPERATION_MAP = new Map<string, OperationSpec>(
  OPERATIONS.map((op) => [op.name, op]),
);

export const RpcRequestSchema = z.object({
  operation: z.string().min(1),
  input: z.record(z.string(), z.unknown()).optional().default({}),
});

/** Deterministic Zod -> JSON Schema converter shared by MCP, /schema, /openapi.json, and CLI. */
export function zodToJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const def = (schema as unknown as { _def: Record<string, unknown> })._def;
  const description = typeof def.description === "string" ? def.description : undefined;
  const withDesc = (node: Record<string, unknown>): Record<string, unknown> =>
    description && !node.description ? { ...node, description } : node;

  const typeName = def.typeName as string;
  switch (typeName) {
    case "ZodOptional":
    case "ZodDefault":
      return withDesc(zodToJsonSchema(def.innerType as z.ZodTypeAny));
    case "ZodNullable": {
      const inner = zodToJsonSchema(def.innerType as z.ZodTypeAny);
      return withDesc({ anyOf: [inner, { type: "null" }] });
    }
    case "ZodString": {
      const out: Record<string, unknown> = { type: "string" };
      const checks = (def.checks as Array<{ kind: string; value?: number }>) ?? [];
      for (const c of checks) {
        if (c.kind === "min" && typeof c.value === "number") out.minLength = c.value;
        if (c.kind === "max" && typeof c.value === "number") out.maxLength = c.value;
      }
      return withDesc(out);
    }
    case "ZodNumber": {
      const checks = (def.checks as Array<{ kind: string; value?: number; inclusive?: boolean }>) ?? [];
      const isInt = checks.some((c) => c.kind === "int");
      const out: Record<string, unknown> = { type: isInt ? "integer" : "number" };
      for (const c of checks) {
        if (c.kind === "min" && typeof c.value === "number") {
          if (c.inclusive === false) out.exclusiveMinimum = c.value;
          else out.minimum = c.value;
        }
        if (c.kind === "max" && typeof c.value === "number") {
          if (c.inclusive === false) out.exclusiveMaximum = c.value;
          else out.maximum = c.value;
        }
      }
      return withDesc(out);
    }
    case "ZodBoolean":
      return withDesc({ type: "boolean" });
    case "ZodEnum":
      return withDesc({ type: "string", enum: [...(def.values as string[])] });
    case "ZodLiteral":
      return withDesc({ const: def.value });
    case "ZodArray":
      return withDesc({
        type: "array",
        items: zodToJsonSchema(def.type as z.ZodTypeAny),
      });
    case "ZodRecord":
      return withDesc({
        type: "object",
        additionalProperties: zodToJsonSchema(def.valueType as z.ZodTypeAny),
      });
    case "ZodUnion":
      return withDesc({
        anyOf: (def.options as z.ZodTypeAny[]).map((opt) => zodToJsonSchema(opt)),
      });
    case "ZodObject": {
      const shape = (def.shape as () => Record<string, z.ZodTypeAny>)();
      const properties: Record<string, unknown> = {};
      const required: string[] = [];
      for (const [key, field] of Object.entries(shape)) {
        properties[key] = zodToJsonSchema(field);
        const fType = ((field as unknown as { _def: { typeName: string } })._def).typeName;
        if (fType !== "ZodOptional" && fType !== "ZodDefault") {
          required.push(key);
        }
      }
      const out: Record<string, unknown> = {
        type: "object",
        properties,
        additionalProperties: false,
      };
      if (required.length > 0) out.required = required;
      return withDesc(out);
    }
    default:
      return withDesc({});
  }
}

export function buildSchemaDocument(baseUrl: string) {
  return {
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    baseUrl,
    endpoints: {
      api: `${baseUrl}/v1`,
      rpc: `${baseUrl}/v1/rpc`,
      mcp: `${baseUrl}/mcp`,
      schema: `${baseUrl}/schema`,
      openapi: `${baseUrl}/openapi.json`,
    },
    providers: [...PROVIDER_IDS],
    operations: OPERATIONS.map((op) => ({
      name: op.name,
      method: op.method,
      path: op.path,
      summary: op.summary,
      description: op.description,
      annotations: op.annotations,
      inputSchema: zodToJsonSchema(op.inputSchema),
    })),
  };
}
