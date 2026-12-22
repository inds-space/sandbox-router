import { handleRequest } from "./api/routes.js";
import { SandboxRouterService } from "./router/service.js";
import { D1RouterStore, type RouterStore } from "./store/d1.js";
import type { Env } from "./types.js";

export function createWorkerHandler(storeFactory?: (env: Env) => RouterStore) {
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const store = storeFactory ? storeFactory(env) : new D1RouterStore(env.DB);
      const service = new SandboxRouterService(env, store);
      return handleRequest(request, env, service);
    },
  };
}

export default createWorkerHandler();
