import {
  connectSandbox,
  createSandbox,
  hasCapability,
  listSandboxes as sdkListSandboxes,
  type Sandbox,
} from "@opencoredev/sandbox-sdk";
import {
  isProviderId,
  listProviderStatuses,
  PROVIDER_REGISTRY,
  resolveProvider,
} from "../providers/registry.js";
import {
  CreateSandboxInput,
  DestroySandboxInput,
  EditFileInput,
  ExecInput,
  GetDefaultProviderInput,
  GetSandboxInput,
  ListFilesInput,
  ListProvidersInput,
  ListSandboxesInput,
  OPERATION_MAP,
  PauseSandboxInput,
  PreviewUrlInput,
  ReadFileInput,
  RemoveFileInput,
  ResumeSandboxInput,
  SearchFilesInput,
  SetDefaultProviderInput,
  SnapshotSandboxInput,
  WriteFileInput,
  type OperationName,
  type ProviderId,
} from "../schema/index.js";
import type { RouterStore, SandboxRecord } from "../store/d1.js";
import type { AuthIdentity, Env } from "../types.js";
import { RouterError, toRouterError } from "./errors.js";

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export class SandboxRouterService {
  constructor(
    private readonly env: Env,
    private readonly store: RouterStore,
  ) {}

  private envDefaultProvider(): ProviderId {
    const raw = this.env.DEFAULT_PROVIDER?.trim();
    if (raw && isProviderId(raw)) return raw;
    return "freestyle";
  }

  async resolveTargetProvider(explicit?: ProviderId): Promise<{
    providerId: ProviderId;
    source: "explicit" | "default";
  }> {
    if (explicit) return { providerId: explicit, source: "explicit" };
    const def = await this.store.getDefaultProvider(this.envDefaultProvider());
    return { providerId: def.provider, source: "default" };
  }

  private async resolveExistingSandbox(
    sandboxRef: string,
    explicitProvider?: ProviderId,
  ): Promise<{
    record: SandboxRecord | null;
    providerId: ProviderId;
    providerSandboxId: string;
  }> {
    // Allow explicit "provider:providerSandboxId" composite IDs directly
    const colonIdx = sandboxRef.indexOf(":");
    const prefix = colonIdx > 0 ? sandboxRef.slice(0, colonIdx) : "";
    const parsedProvider = isProviderId(prefix) ? prefix : undefined;
    const parsedRawId = parsedProvider ? sandboxRef.slice(colonIdx + 1) : undefined;

    const record = await this.store.findSandbox(sandboxRef, explicitProvider ?? parsedProvider);
    if (record) {
      if (explicitProvider && record.provider !== explicitProvider) {
        throw new RouterError(
          409,
          "provider_mismatch",
          `Sandbox '${sandboxRef}' belongs to provider '${record.provider}', not '${explicitProvider}'.`,
          { expectedProvider: record.provider, requestedProvider: explicitProvider },
        );
      }
      return {
        record,
        providerId: record.provider,
        providerSandboxId: record.providerSandboxId,
      };
    }

    if (explicitProvider || parsedProvider) {
      const providerId = (explicitProvider ?? parsedProvider)!;
      return {
        record: null,
        providerId,
        providerSandboxId: parsedRawId || sandboxRef,
      };
    }

    throw new RouterError(
      404,
      "sandbox_not_found",
      `Sandbox '${sandboxRef}' was not found in router state. Pass 'provider' if targeting a sandbox created outside sandbox-router.`,
    );
  }

  private async withConnectedSandbox<T>(
    sandboxRef: string,
    explicitProvider: ProviderId | undefined,
    fn: (box: Sandbox, meta: { providerId: ProviderId; providerSandboxId: string; record: SandboxRecord | null }) => Promise<T>,
  ): Promise<T> {
    const resolved = await this.resolveExistingSandbox(sandboxRef, explicitProvider);
    const provider = resolveProvider(resolved.providerId, this.env);
    const box = await connectSandbox(provider, resolved.providerSandboxId, {
      recoverSecrets: false,
    });
    try {
      return await fn(box as unknown as Sandbox, resolved);
    } finally {
      try {
        await box.close();
      } catch {
        // Ignore close errors after operation completes
      }
    }
  }

  /** Unified dispatcher invoked by HTTP REST, HTTP RPC, MCP, and CLI. */
  async invoke(
    operation: string,
    rawInput: unknown,
    identity: AuthIdentity,
  ): Promise<unknown> {
    const spec = OPERATION_MAP.get(operation);
    if (!spec) {
      throw new RouterError(404, "unknown_operation", `Unknown operation: ${operation}`);
    }
    try {
      const input = spec.inputSchema.parse(rawInput ?? {});
      return await this.dispatch(operation as OperationName, input, identity);
    } catch (err) {
      throw toRouterError(err);
    }
  }

  private async dispatch(
    operation: OperationName,
    input: unknown,
    identity: AuthIdentity,
  ): Promise<unknown> {
    switch (operation) {
      case "list_providers": {
        ListProvidersInput.parse(input);
        const def = await this.store.getDefaultProvider(this.envDefaultProvider());
        const providers = listProviderStatuses(this.env, def.provider);
        return {
          defaultProvider: def.provider,
          defaultSource: def.source,
          updatedAt: def.updatedAt,
          updatedBy: def.updatedBy,
          providers,
        };
      }

      case "get_default_provider": {
        GetDefaultProviderInput.parse(input);
        const def = await this.store.getDefaultProvider(this.envDefaultProvider());
        const configured = PROVIDER_REGISTRY[def.provider].isConfigured(this.env);
        return {
          provider: def.provider,
          configured,
          source: def.source,
          updatedAt: def.updatedAt,
          updatedBy: def.updatedBy,
        };
      }

      case "set_default_provider": {
        const req = SetDefaultProviderInput.parse(input);
        const desc = PROVIDER_REGISTRY[req.provider];
        if (!desc.isConfigured(this.env) && !req.force) {
          throw new RouterError(
            400,
            "provider_not_configured",
            `Cannot set default provider to '${req.provider}' because its credentials (${desc.requiredSecrets.join(", ") || "ENABLE_MEMORY_PROVIDER"}) are not configured. Pass force=true to override.`,
            {
              provider: req.provider,
              requiredSecrets: [...desc.requiredSecrets],
            },
          );
        }
        const prev = await this.store.getDefaultProvider(this.envDefaultProvider());
        const next = await this.store.setDefaultProvider(req.provider, identity.subject);
        return {
          previous: prev.provider,
          provider: next.provider,
          configured: desc.isConfigured(this.env),
          updatedAt: next.updatedAt,
          updatedBy: next.updatedBy,
        };
      }

      case "create_sandbox": {
        const req = CreateSandboxInput.parse(input);
        if (req.key && !req.provider) {
          const existingByKey = await this.store.findSandbox(req.key);
          if (existingByKey) {
            return {
              id: existingByKey.id,
              key: existingByKey.sandboxKey,
              provider: existingByKey.provider,
              providerSandboxId: existingByKey.providerSandboxId,
              providerSelection: "key_reused",
              status: existingByKey.status,
              labels: existingByKey.labels,
              createdAt: existingByKey.createdAt,
            };
          }
        }

        const { providerId, source } = await this.resolveTargetProvider(req.provider);
        const provider = resolveProvider(providerId, this.env);
        const locator = req.key ? this.store.createLocator(providerId) : undefined;

        const box = await createSandbox(provider, {
          ...(req.key ? { key: req.key, locator } : {}),
          ...(req.from ? { from: req.from } : {}),
          ...(req.size ? { size: req.size } : {}),
          ...(req.env ? { env: req.env } : {}),
          ...(req.labels ? { labels: req.labels } : {}),
          ...(req.network ? { network: req.network } : {}),
          ...(req.ports ? { ports: req.ports } : {}),
          ...(req.idleTimeoutMs ? { idleTimeoutMs: req.idleTimeoutMs } : {}),
          ...(req.timeoutMs ? { timeoutMs: req.timeoutMs } : {}),
        });

        try {
          const routerId = `${providerId}:${box.id}`;
          const rec = await this.store.upsertSandbox({
            id: routerId,
            sandboxKey: req.key ?? null,
            provider: providerId,
            providerSandboxId: box.id,
            status: "running",
            labels: req.labels ?? {},
            metadata: {
              from: req.from ?? null,
              createdBy: identity.subject,
            },
          });

          return {
            id: rec.id,
            key: rec.sandboxKey,
            provider: rec.provider,
            providerSandboxId: rec.providerSandboxId,
            providerSelection: source,
            status: rec.status,
            labels: rec.labels,
            capabilities: Array.from(provider.capabilities ?? []),
            createdAt: rec.createdAt,
          };
        } finally {
          await box.close();
        }
      }

      case "list_sandboxes": {
        const req = ListSandboxesInput.parse(input);
        const tracked = await this.store.listSandboxes({
          provider: req.provider,
          status: req.status,
          limit: req.limit,
        });

        if (!req.sync) {
          return { sandboxes: tracked, count: tracked.length };
        }

        const targetProviders: ProviderId[] = req.provider
          ? [req.provider]
          : [(await this.resolveTargetProvider()).providerId];

        const live: Array<Record<string, unknown>> = [];
        for (const pid of targetProviders) {
          const provider = resolveProvider(pid, this.env);
          const list = await sdkListSandboxes(provider);
          for (const info of list) {
            live.push({
              id: `${pid}:${info.id}`,
              provider: pid,
              providerSandboxId: info.id,
              key: info.key ?? null,
              status: info.state,
              labels: info.labels,
              createdAt: new Date(info.createdAt).toISOString(),
            });
          }
        }
        return { sandboxes: tracked, live, count: tracked.length };
      }

      case "get_sandbox": {
        const req = GetSandboxInput.parse(input);
        const resolved = await this.resolveExistingSandbox(req.sandbox, req.provider);
        return {
          id: resolved.record?.id ?? `${resolved.providerId}:${resolved.providerSandboxId}`,
          key: resolved.record?.sandboxKey ?? null,
          provider: resolved.providerId,
          providerSandboxId: resolved.providerSandboxId,
          status: resolved.record?.status ?? "running",
          labels: resolved.record?.labels ?? {},
          metadata: resolved.record?.metadata ?? {},
          createdAt: resolved.record?.createdAt ?? null,
          updatedAt: resolved.record?.updatedAt ?? null,
        };
      }

      case "destroy_sandbox": {
        const req = DestroySandboxInput.parse(input);
        const resolved = await this.resolveExistingSandbox(req.sandbox, req.provider);
        const provider = resolveProvider(resolved.providerId, this.env);
        const box = await connectSandbox(provider, resolved.providerSandboxId, {
          recoverSecrets: false,
        });
        await box.destroy();
        if (resolved.record) {
          await this.store.markSandboxDestroyed(resolved.record.id);
        }
        return {
          destroyed: true,
          id: resolved.record?.id ?? `${resolved.providerId}:${resolved.providerSandboxId}`,
          provider: resolved.providerId,
          providerSandboxId: resolved.providerSandboxId,
        };
      }

      case "exec": {
        const req = ExecInput.parse(input);
        const runOpts = {
          ...(req.cwd ? { cwd: req.cwd } : {}),
          ...(req.env ? { env: req.env } : {}),
          ...(req.stdin !== undefined ? { stdin: req.stdin } : {}),
          ...(req.timeoutMs ? { timeoutMs: req.timeoutMs } : {}),
          ...(req.maxOutputBytes ? { maxOutputBytes: req.maxOutputBytes } : {}),
        };

        // Persistent sandbox execution
        if (req.sandbox) {
          return await this.withConnectedSandbox(req.sandbox, req.provider, async (box, meta) => {
            const result = await box.run(req.command, runOpts);
            return {
              provider: meta.providerId,
              sandboxId: meta.record?.id ?? `${meta.providerId}:${meta.providerSandboxId}`,
              providerSandboxId: meta.providerSandboxId,
              key: meta.record?.sandboxKey ?? null,
              ephemeral: false,
              ok: result.ok,
              exitCode: result.exitCode,
              stdout: result.stdout,
              stderr: result.stderr,
              timedOut: result.timedOut,
              truncated: result.truncated,
              cwd: result.cwd,
              command: result.command,
            };
          });
        }

        // Ephemeral one-shot execution (uses explicit provider or current default)
        const { providerId, source } = await this.resolveTargetProvider(req.provider);
        const provider = resolveProvider(providerId, this.env);
        const box = await createSandbox(provider, {
          ...(req.from ? { from: req.from } : {}),
          ...(req.size ? { size: req.size } : {}),
          ...(req.env ? { env: req.env } : {}),
        });
        try {
          const result = await box.run(req.command, runOpts);
          return {
            provider: providerId,
            providerSelection: source,
            providerSandboxId: box.id,
            ephemeral: true,
            ok: result.ok,
            exitCode: result.exitCode,
            stdout: result.stdout,
            stderr: result.stderr,
            timedOut: result.timedOut,
            truncated: result.truncated,
            cwd: result.cwd,
            command: result.command,
          };
        } finally {
          try {
            await box.destroy();
          } catch {
            // Best-effort cleanup of ephemeral sandbox
          }
        }
      }

      case "read_file": {
        const req = ReadFileInput.parse(input);
        return await this.withConnectedSandbox(req.sandbox, req.provider, async (box, meta) => {
          if (req.encoding === "base64") {
            const bytes = await box.files.read(req.path, { as: "bytes" });
            return {
              provider: meta.providerId,
              sandboxId: meta.record?.id ?? `${meta.providerId}:${meta.providerSandboxId}`,
              path: req.path,
              encoding: "base64",
              content: bytesToBase64(bytes),
              bytes: bytes.byteLength,
            };
          }
          const text = await box.files.read(req.path);
          return {
            provider: meta.providerId,
            sandboxId: meta.record?.id ?? `${meta.providerId}:${meta.providerSandboxId}`,
            path: req.path,
            encoding: "utf8",
            content: text,
            bytes: new TextEncoder().encode(text).byteLength,
          };
        });
      }

      case "write_file": {
        const req = WriteFileInput.parse(input);
        return await this.withConnectedSandbox(req.sandbox, req.provider, async (box, meta) => {
          const data = req.encoding === "base64" ? base64ToBytes(req.content) : req.content;
          await box.files.write(req.path, data, req.mode !== undefined ? { mode: req.mode } : undefined);
          return {
            written: true,
            provider: meta.providerId,
            sandboxId: meta.record?.id ?? `${meta.providerId}:${meta.providerSandboxId}`,
            path: req.path,
          };
        });
      }

      case "edit_file": {
        const req = EditFileInput.parse(input);
        return await this.withConnectedSandbox(req.sandbox, req.provider, async (box, meta) => {
          await box.files.edit(req.path, { find: req.find, replace: req.replace });
          return {
            edited: true,
            provider: meta.providerId,
            sandboxId: meta.record?.id ?? `${meta.providerId}:${meta.providerSandboxId}`,
            path: req.path,
          };
        });
      }

      case "remove_file": {
        const req = RemoveFileInput.parse(input);
        return await this.withConnectedSandbox(req.sandbox, req.provider, async (box, meta) => {
          await box.files.remove(req.path, req.recursive !== undefined ? { recursive: req.recursive } : undefined);
          return {
            removed: true,
            provider: meta.providerId,
            sandboxId: meta.record?.id ?? `${meta.providerId}:${meta.providerSandboxId}`,
            path: req.path,
          };
        });
      }

      case "list_files": {
        const req = ListFilesInput.parse(input);
        return await this.withConnectedSandbox(req.sandbox, req.provider, async (box, meta) => {
          const files = await box.files.list(req.path, {
            ...(req.recursive !== undefined ? { recursive: req.recursive } : {}),
            ...(req.glob ? { glob: req.glob } : {}),
          });
          return {
            provider: meta.providerId,
            sandboxId: meta.record?.id ?? `${meta.providerId}:${meta.providerSandboxId}`,
            path: req.path ?? "/workspace",
            files,
          };
        });
      }

      case "search_files": {
        const req = SearchFilesInput.parse(input);
        return await this.withConnectedSandbox(req.sandbox, req.provider, async (box, meta) => {
          const matches = await box.files.search(req.query, {
            ...(req.path ? { path: req.path } : {}),
            ...(req.glob ? { glob: req.glob } : {}),
            ...(req.maxMatches ? { maxMatches: req.maxMatches } : {}),
          });
          return {
            provider: meta.providerId,
            sandboxId: meta.record?.id ?? `${meta.providerId}:${meta.providerSandboxId}`,
            query: req.query,
            matches,
          };
        });
      }

      case "preview_url": {
        const req = PreviewUrlInput.parse(input);
        return await this.withConnectedSandbox(req.sandbox, req.provider, async (box, meta) => {
          const preview = await box.preview(req.port, {
            ...(req.path ? { path: req.path } : {}),
            ...(req.waitMs !== undefined ? { waitMs: req.waitMs } : {}),
          });
          return {
            provider: meta.providerId,
            sandboxId: meta.record?.id ?? `${meta.providerId}:${meta.providerSandboxId}`,
            port: req.port,
            ...preview,
          };
        });
      }

      case "pause_sandbox": {
        const req = PauseSandboxInput.parse(input);
        return await this.withConnectedSandbox(req.sandbox, req.provider, async (box, meta) => {
          if (!hasCapability(box, "pause") || typeof box.pause !== "function") {
            throw new RouterError(
              400,
              "capability_unsupported",
              `Provider '${meta.providerId}' does not support pausing sandboxes.`,
            );
          }
          await box.pause();
          if (meta.record) await this.store.updateSandboxStatus(meta.record.id, "paused");
          return {
            paused: true,
            provider: meta.providerId,
            sandboxId: meta.record?.id ?? `${meta.providerId}:${meta.providerSandboxId}`,
          };
        });
      }

      case "resume_sandbox": {
        const req = ResumeSandboxInput.parse(input);
        return await this.withConnectedSandbox(req.sandbox, req.provider, async (box, meta) => {
          if (!hasCapability(box, "pause") || typeof box.resume !== "function") {
            throw new RouterError(
              400,
              "capability_unsupported",
              `Provider '${meta.providerId}' does not support resuming sandboxes.`,
            );
          }
          await box.resume();
          if (meta.record) await this.store.updateSandboxStatus(meta.record.id, "running");
          return {
            resumed: true,
            provider: meta.providerId,
            sandboxId: meta.record?.id ?? `${meta.providerId}:${meta.providerSandboxId}`,
          };
        });
      }

      case "snapshot_sandbox": {
        const req = SnapshotSandboxInput.parse(input);
        return await this.withConnectedSandbox(req.sandbox, req.provider, async (box, meta) => {
          if (!hasCapability(box, "snapshot") || typeof box.snapshot !== "function") {
            throw new RouterError(
              400,
              "capability_unsupported",
              `Provider '${meta.providerId}' does not support snapshotting sandboxes.`,
            );
          }
          const snap = await box.snapshot(
            req.expiresInMs !== undefined ? { expiresInMs: req.expiresInMs } : undefined,
          );
          return {
            snapshotId: snap.id,
            provider: meta.providerId,
            sandboxId: meta.record?.id ?? `${meta.providerId}:${meta.providerSandboxId}`,
          };
        });
      }
    }
  }
}
