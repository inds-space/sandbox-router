import type { Provider } from "@opencoredev/sandbox-sdk/provider";
import { agent37 } from "@opencoredev/sandbox-sdk/agent37";
import { boat } from "@opencoredev/sandbox-sdk/boat";
import { buddy } from "@opencoredev/sandbox-sdk/buddy";
import { daytona } from "@opencoredev/sandbox-sdk/daytona";
import { e2b } from "@opencoredev/sandbox-sdk/e2b";
import { freestyle } from "@opencoredev/sandbox-sdk/freestyle";
import { instabox } from "@opencoredev/sandbox-sdk/instabox";
import { maritime } from "@opencoredev/sandbox-sdk/maritime";
import { memory } from "@opencoredev/sandbox-sdk/memory";
import { sandboxer } from "@opencoredev/sandbox-sdk/sandboxer";
import { styne } from "@opencoredev/sandbox-sdk/styne";
import { superserve } from "@opencoredev/sandbox-sdk/superserve";
import { PROVIDER_IDS, type ProviderId } from "../schema/index.js";
import { RouterError } from "../router/errors.js";
import type { Env } from "../types.js";

export interface ProviderDescriptor {
  readonly id: ProviderId;
  readonly label: string;
  readonly requiredSecrets: readonly string[];
  readonly isConfigured: (env: Env) => boolean;
  readonly create: (env: Env) => Provider;
}

let sharedMemoryProvider: Provider | null = null;

export function resetMemoryProvider(): void {
  sharedMemoryProvider = null;
}

function getMemoryProvider(): Provider {
  if (!sharedMemoryProvider) {
    sharedMemoryProvider = memory() as unknown as Provider;
  }
  return sharedMemoryProvider;
}

const has = (val: string | undefined): boolean => Boolean(val && val.trim().length > 0);

export const PROVIDER_REGISTRY: Record<ProviderId, ProviderDescriptor> = {
  freestyle: {
    id: "freestyle",
    label: "Freestyle",
    requiredSecrets: ["FREESTYLE_API_KEY"],
    isConfigured: (env) => has(env.FREESTYLE_API_KEY),
    create: (env) =>
      freestyle({
        apiKey: env.FREESTYLE_API_KEY,
        ...(has(env.FREESTYLE_BASE_URL) ? { baseUrl: env.FREESTYLE_BASE_URL } : {}),
      }) as unknown as Provider,
  },
  agent37: {
    id: "agent37",
    label: "Agent 37",
    requiredSecrets: ["AGENT37_API_KEY"],
    isConfigured: (env) => has(env.AGENT37_API_KEY),
    create: (env) =>
      agent37({
        apiKey: env.AGENT37_API_KEY,
        ...(has(env.AGENT37_API_URL) ? { baseUrl: env.AGENT37_API_URL } : {}),
      }) as unknown as Provider,
  },
  e2b: {
    id: "e2b",
    label: "E2B",
    requiredSecrets: ["E2B_API_KEY"],
    isConfigured: (env) => has(env.E2B_API_KEY),
    create: (env) =>
      e2b({
        apiKey: env.E2B_API_KEY,
        ...(has(env.E2B_API_URL) ? { apiUrl: env.E2B_API_URL } : {}),
      }) as unknown as Provider,
  },
  daytona: {
    id: "daytona",
    label: "Daytona",
    requiredSecrets: ["DAYTONA_API_KEY"],
    isConfigured: (env) => has(env.DAYTONA_API_KEY),
    create: (env) =>
      daytona({
        apiKey: env.DAYTONA_API_KEY,
        ...(has(env.DAYTONA_BASE_URL) ? { baseUrl: env.DAYTONA_BASE_URL } : {}),
      }) as unknown as Provider,
  },
  boat: {
    id: "boat",
    label: "Boat",
    requiredSecrets: ["BOAT_API_KEY"],
    isConfigured: (env) => has(env.BOAT_API_KEY),
    create: (env) =>
      boat({
        apiKey: env.BOAT_API_KEY,
        ...(has(env.BOAT_BASE_URL) ? { baseUrl: env.BOAT_BASE_URL } : {}),
      }) as unknown as Provider,
  },
  superserve: {
    id: "superserve",
    label: "Superserve",
    requiredSecrets: ["SUPERSERVE_API_KEY"],
    isConfigured: (env) => has(env.SUPERSERVE_API_KEY),
    create: (env) =>
      superserve({
        apiKey: env.SUPERSERVE_API_KEY,
        ...(has(env.SUPERSERVE_BASE_URL) ? { baseUrl: env.SUPERSERVE_BASE_URL } : {}),
      }) as unknown as Provider,
  },
  instabox: {
    id: "instabox",
    label: "InstaBox",
    requiredSecrets: ["INSTABOX_API_KEY"],
    isConfigured: (env) => has(env.INSTABOX_API_KEY),
    create: (env) =>
      instabox({
        apiKey: env.INSTABOX_API_KEY,
        ...(has(env.INSTABOX_API_URL) ? { baseUrl: env.INSTABOX_API_URL } : {}),
      }) as unknown as Provider,
  },
  maritime: {
    id: "maritime",
    label: "Maritime",
    requiredSecrets: ["MARITIME_API_KEY"],
    isConfigured: (env) => has(env.MARITIME_API_KEY),
    create: (env) =>
      maritime({
        apiKey: env.MARITIME_API_KEY,
        ...(has(env.MARITIME_API_URL) ? { baseUrl: env.MARITIME_API_URL } : {}),
      }) as unknown as Provider,
  },
  styne: {
    id: "styne",
    label: "Styne",
    requiredSecrets: ["STYNE_API_KEY"],
    isConfigured: (env) => has(env.STYNE_API_KEY),
    create: (env) =>
      styne({
        apiKey: env.STYNE_API_KEY,
        ...(has(env.STYNE_API_URL) ? { baseUrl: env.STYNE_API_URL } : {}),
      }) as unknown as Provider,
  },
  buddy: {
    id: "buddy",
    label: "Buddy",
    requiredSecrets: ["BUDDY_TOKEN", "BUDDY_WORKSPACE"],
    isConfigured: (env) => has(env.BUDDY_TOKEN) && has(env.BUDDY_WORKSPACE),
    create: (env) =>
      buddy({
        token: env.BUDDY_TOKEN,
        workspace: env.BUDDY_WORKSPACE,
        ...(has(env.BUDDY_PROJECT) ? { project: env.BUDDY_PROJECT } : {}),
        ...(has(env.BUDDY_API_URL) ? { baseUrl: env.BUDDY_API_URL } : {}),
      }) as unknown as Provider,
  },
  sandboxer: {
    id: "sandboxer",
    label: "Sandboxer",
    requiredSecrets: ["SANDBOXER_API_KEY"],
    isConfigured: (env) => has(env.SANDBOXER_API_KEY),
    create: (env) =>
      sandboxer({
        apiKey: env.SANDBOXER_API_KEY,
        ...(has(env.SANDBOXER_BASE_URL) ? { baseUrl: env.SANDBOXER_BASE_URL } : {}),
      }) as unknown as Provider,
  },
  memory: {
    id: "memory",
    label: "Memory (in-process test provider)",
    requiredSecrets: [],
    isConfigured: (env) => env.ENABLE_MEMORY_PROVIDER === "true",
    create: () => getMemoryProvider(),
  },
};

export function isProviderId(value: string): value is ProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(value);
}

export function resolveProvider(id: ProviderId, env: Env): Provider {
  const desc = PROVIDER_REGISTRY[id];
  if (!desc) {
    throw new RouterError(400, "unknown_provider", `Unknown sandbox provider: ${id}`, {
      supportedProviders: [...PROVIDER_IDS],
    });
  }
  if (!desc.isConfigured(env)) {
    const configured = PROVIDER_IDS.filter((p) => PROVIDER_REGISTRY[p].isConfigured(env));
    throw new RouterError(
      503,
      "provider_not_configured",
      `Provider '${id}' is not configured on this worker. Missing: ${desc.requiredSecrets.join(", ") || "ENABLE_MEMORY_PROVIDER=true"}.`,
      {
        provider: id,
        requiredSecrets: [...desc.requiredSecrets],
        configuredProviders: configured,
      },
    );
  }
  return desc.create(env);
}

export interface ProviderStatusInfo {
  id: ProviderId;
  label: string;
  configured: boolean;
  isDefault: boolean;
  capabilities: string[];
  requiredSecrets: string[];
}

export function listProviderStatuses(env: Env, defaultProvider: ProviderId): ProviderStatusInfo[] {
  return PROVIDER_IDS.map((id) => {
    const desc = PROVIDER_REGISTRY[id];
    const configured = desc.isConfigured(env);
    let capabilities: string[] = [];
    try {
      const instance = desc.create(env);
      capabilities = Array.from(instance.capabilities ?? []);
    } catch {
      capabilities = [];
    }
    return {
      id,
      label: desc.label,
      configured,
      isDefault: id === defaultProvider,
      capabilities,
      requiredSecrets: [...desc.requiredSecrets],
    };
  });
}
