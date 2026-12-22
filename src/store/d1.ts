import type { Locator } from "@opencoredev/sandbox-sdk";
import { isProviderId } from "../providers/registry.js";
import type { ProviderId } from "../schema/index.js";

export interface SandboxRecord {
  id: string;
  sandboxKey: string | null;
  provider: ProviderId;
  providerSandboxId: string;
  status: "running" | "paused" | "stopped" | "destroyed";
  labels: Record<string, string>;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface DefaultProviderRecord {
  provider: ProviderId;
  source: "database" | "env" | "builtin";
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface RouterStore {
  getDefaultProvider(fallback: ProviderId): Promise<DefaultProviderRecord>;
  setDefaultProvider(provider: ProviderId, actor: string): Promise<DefaultProviderRecord>;
  upsertSandbox(record: Omit<SandboxRecord, "createdAt" | "updatedAt"> & { createdAt?: string; updatedAt?: string }): Promise<SandboxRecord>;
  findSandbox(idOrKey: string, provider?: ProviderId): Promise<SandboxRecord | null>;
  listSandboxes(filter: {
    provider?: ProviderId;
    status?: "running" | "paused" | "stopped" | "destroyed" | "all";
    limit?: number;
  }): Promise<SandboxRecord[]>;
  updateSandboxStatus(id: string, status: SandboxRecord["status"]): Promise<void>;
  markSandboxDestroyed(id: string): Promise<void>;
  createLocator(provider: ProviderId): Locator;
}

interface SandboxRow {
  id: string;
  sandbox_key: string | null;
  provider: string;
  provider_sandbox_id: string;
  status: string;
  labels_json: string;
  metadata_json: string;
  created_at: string;
  updated_at: string;
}

function rowToRecord(row: SandboxRow): SandboxRecord {
  return {
    id: row.id,
    sandboxKey: row.sandbox_key,
    provider: (isProviderId(row.provider) ? row.provider : "freestyle") as ProviderId,
    providerSandboxId: row.provider_sandbox_id,
    status: (row.status as SandboxRecord["status"]) ?? "running",
    labels: safeParseJson<Record<string, string>>(row.labels_json, {}),
    metadata: safeParseJson<Record<string, unknown>>(row.metadata_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class D1RouterStore implements RouterStore {
  constructor(private readonly db: D1Database) {}

  async getDefaultProvider(fallback: ProviderId): Promise<DefaultProviderRecord> {
    const row = await this.db
      .prepare("SELECT value, updated_at, updated_by FROM router_config WHERE key = 'default_provider'")
      .first<{ value: string; updated_at: string; updated_by: string | null }>();

    if (row && isProviderId(row.value)) {
      return {
        provider: row.value,
        source: "database",
        updatedAt: row.updated_at,
        updatedBy: row.updated_by,
      };
    }

    return {
      provider: fallback,
      source: "env",
      updatedAt: null,
      updatedBy: null,
    };
  }

  async setDefaultProvider(provider: ProviderId, actor: string): Promise<DefaultProviderRecord> {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO router_config (key, value, updated_at, updated_by)
         VALUES ('default_provider', ?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      )
      .bind(provider, now, actor)
      .run();

    return {
      provider,
      source: "database",
      updatedAt: now,
      updatedBy: actor,
    };
  }

  async upsertSandbox(
    record: Omit<SandboxRecord, "createdAt" | "updatedAt"> & { createdAt?: string; updatedAt?: string },
  ): Promise<SandboxRecord> {
    const now = new Date().toISOString();
    const createdAt = record.createdAt ?? now;
    const updatedAt = record.updatedAt ?? now;

    await this.db
      .prepare(
        `INSERT INTO sandboxes (id, sandbox_key, provider, provider_sandbox_id, status, labels_json, metadata_json, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET
           sandbox_key = excluded.sandbox_key,
           provider = excluded.provider,
           provider_sandbox_id = excluded.provider_sandbox_id,
           status = excluded.status,
           labels_json = excluded.labels_json,
           metadata_json = excluded.metadata_json,
           updated_at = excluded.updated_at`,
      )
      .bind(
        record.id,
        record.sandboxKey,
        record.provider,
        record.providerSandboxId,
        record.status,
        JSON.stringify(record.labels),
        JSON.stringify(record.metadata),
        createdAt,
        updatedAt,
      )
      .run();

    return {
      ...record,
      createdAt,
      updatedAt,
    };
  }

  async findSandbox(idOrKey: string, provider?: ProviderId): Promise<SandboxRecord | null> {
    let row: SandboxRow | null = null;
    if (provider) {
      row = await this.db
        .prepare(
          `SELECT * FROM sandboxes
           WHERE status != 'destroyed'
             AND provider = ?2
             AND (id = ?1 OR sandbox_key = ?1 OR provider_sandbox_id = ?1)
           ORDER BY updated_at DESC LIMIT 1`,
        )
        .bind(idOrKey, provider)
        .first<SandboxRow>();
    } else {
      row = await this.db
        .prepare(
          `SELECT * FROM sandboxes
           WHERE status != 'destroyed'
             AND (id = ?1 OR sandbox_key = ?1 OR provider_sandbox_id = ?1)
           ORDER BY updated_at DESC LIMIT 1`,
        )
        .bind(idOrKey)
        .first<SandboxRow>();
    }
    return row ? rowToRecord(row) : null;
  }

  async listSandboxes(filter: {
    provider?: ProviderId;
    status?: "running" | "paused" | "stopped" | "destroyed" | "all";
    limit?: number;
  }): Promise<SandboxRecord[]> {
    const clauses: string[] = [];
    const binds: unknown[] = [];

    if (filter.provider) {
      binds.push(filter.provider);
      clauses.push(`provider = ?${binds.length}`);
    }
    if (filter.status && filter.status !== "all") {
      binds.push(filter.status);
      clauses.push(`status = ?${binds.length}`);
    } else if (!filter.status) {
      clauses.push(`status != 'destroyed'`);
    }

    const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
    binds.push(limit);

    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const sql = `SELECT * FROM sandboxes ${where} ORDER BY updated_at DESC LIMIT ?${binds.length}`;
    const res = await this.db.prepare(sql).bind(...binds).all<SandboxRow>();
    return (res.results ?? []).map(rowToRecord);
  }

  async updateSandboxStatus(id: string, status: SandboxRecord["status"]): Promise<void> {
    await this.db
      .prepare("UPDATE sandboxes SET status = ?2, updated_at = ?3 WHERE id = ?1")
      .bind(id, status, new Date().toISOString())
      .run();
  }

  async markSandboxDestroyed(id: string): Promise<void> {
    await this.db
      .prepare(
        "UPDATE sandboxes SET status = 'destroyed', sandbox_key = NULL, updated_at = ?2 WHERE id = ?1",
      )
      .bind(id, new Date().toISOString())
      .run();
  }

  createLocator(provider: ProviderId): Locator {
    return {
      get: async (key: string) => {
        const row = await this.db
          .prepare(
            "SELECT provider_sandbox_id FROM sandboxes WHERE sandbox_key = ?1 AND provider = ?2 AND status != 'destroyed' LIMIT 1",
          )
          .bind(key, provider)
          .first<{ provider_sandbox_id: string }>();
        return row?.provider_sandbox_id ?? undefined;
      },
      set: async (key: string, providerSandboxId: string) => {
        const existing = await this.findSandbox(key, provider);
        await this.upsertSandbox({
          id: existing?.id ?? `${provider}:${providerSandboxId}`,
          sandboxKey: key,
          provider,
          providerSandboxId,
          status: "running",
          labels: existing?.labels ?? {},
          metadata: existing?.metadata ?? {},
          createdAt: existing?.createdAt,
        });
      },
      delete: async (key: string) => {
        await this.db
          .prepare("UPDATE sandboxes SET status = 'destroyed', sandbox_key = NULL, updated_at = ?2 WHERE sandbox_key = ?1 AND provider = ?3")
          .bind(key, new Date().toISOString(), provider)
          .run();
      },
    };
  }
}

/** In-memory RouterStore implementation for tests. */
export class MemoryRouterStore implements RouterStore {
  private defaultRecord: DefaultProviderRecord | null = null;
  private records = new Map<string, SandboxRecord>();

  async getDefaultProvider(fallback: ProviderId): Promise<DefaultProviderRecord> {
    return (
      this.defaultRecord ?? {
        provider: fallback,
        source: "env",
        updatedAt: null,
        updatedBy: null,
      }
    );
  }

  async setDefaultProvider(provider: ProviderId, actor: string): Promise<DefaultProviderRecord> {
    this.defaultRecord = {
      provider,
      source: "database",
      updatedAt: new Date().toISOString(),
      updatedBy: actor,
    };
    return this.defaultRecord;
  }

  async upsertSandbox(
    record: Omit<SandboxRecord, "createdAt" | "updatedAt"> & { createdAt?: string; updatedAt?: string },
  ): Promise<SandboxRecord> {
    const now = new Date().toISOString();
    const existing = this.records.get(record.id);
    const full: SandboxRecord = {
      ...record,
      createdAt: record.createdAt ?? existing?.createdAt ?? now,
      updatedAt: record.updatedAt ?? now,
    };
    this.records.set(full.id, full);
    return full;
  }

  async findSandbox(idOrKey: string, provider?: ProviderId): Promise<SandboxRecord | null> {
    for (const r of this.records.values()) {
      if (r.status === "destroyed") continue;
      if (provider && r.provider !== provider) continue;
      if (r.id === idOrKey || r.sandboxKey === idOrKey || r.providerSandboxId === idOrKey) {
        return r;
      }
    }
    return null;
  }

  async listSandboxes(filter: {
    provider?: ProviderId;
    status?: "running" | "paused" | "stopped" | "destroyed" | "all";
    limit?: number;
  }): Promise<SandboxRecord[]> {
    const out = [...this.records.values()].filter((r) => {
      if (filter.provider && r.provider !== filter.provider) return false;
      if (filter.status && filter.status !== "all") return r.status === filter.status;
      if (!filter.status) return r.status !== "destroyed";
      return true;
    });
    return out.slice(0, filter.limit ?? 100);
  }

  async updateSandboxStatus(id: string, status: SandboxRecord["status"]): Promise<void> {
    const r = this.records.get(id);
    if (r) {
      r.status = status;
      r.updatedAt = new Date().toISOString();
    }
  }

  async markSandboxDestroyed(id: string): Promise<void> {
    const r = this.records.get(id);
    if (r) {
      r.status = "destroyed";
      r.sandboxKey = null;
      r.updatedAt = new Date().toISOString();
    }
  }

  createLocator(provider: ProviderId): Locator {
    return {
      get: async (key: string) => {
        const rec = await this.findSandbox(key, provider);
        return rec?.providerSandboxId;
      },
      set: async (key: string, providerSandboxId: string) => {
        const existing = await this.findSandbox(key, provider);
        await this.upsertSandbox({
          id: existing?.id ?? `${provider}:${providerSandboxId}`,
          sandboxKey: key,
          provider,
          providerSandboxId,
          status: "running",
          labels: existing?.labels ?? {},
          metadata: existing?.metadata ?? {},
          createdAt: existing?.createdAt,
        });
      },
      delete: async (key: string) => {
        const rec = await this.findSandbox(key, provider);
        if (rec) await this.markSandboxDestroyed(rec.id);
      },
    };
  }
}
