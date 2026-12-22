import { handleRequest } from "./api/routes.js";
import { SandboxRouterService } from "./router/service.js";
import { D1RouterStore, type RouterStore } from "./store/d1.js";
import type { Env } from "./types.js";

/**
 * Cloudflare Workers `fetch()` only accepts `redirect: "follow" | "manual"`.
 * Several @opencoredev/sandbox-sdk HTTP adapters pass `redirect: "error"` to
 * prevent credential leakage across redirects. Shimming `"error"` -> `"manual"`
 * + throwing on 3xx responses preserves identical security semantics on Workers.
 */
let fetchPatched = false;
function installWorkersFetchShim(): void {
  if (fetchPatched || typeof globalThis.fetch !== "function") return;
  fetchPatched = true;
  const nativeFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (init && init.redirect === "error") {
      const nextInit: RequestInit = { ...init, redirect: "manual" };
      return nativeFetch(input, nextInit).then((res) => {
        if (res.status >= 300 && res.status < 400 && res.headers.has("location")) {
          throw new TypeError(`Unexpected redirect (${res.status}) refused`);
        }
        return res;
      });
    }
    return nativeFetch(input, init);
  }) as typeof fetch;
}

export function createWorkerHandler(storeFactory?: (env: Env) => RouterStore) {
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      installWorkersFetchShim();
      const store = storeFactory ? storeFactory(env) : new D1RouterStore(env.DB);
      const service = new SandboxRouterService(env, store);
      return handleRequest(request, env, service);
    },
  };
}

export default createWorkerHandler();
