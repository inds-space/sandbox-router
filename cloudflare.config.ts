import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "sandbox-router",
    entrypoint: "index.ts",
    compatibilityDate: "2026-08-07",
    compatibilityFlags: ["nodejs_compat"],
    workersDev: false,
    previewUrls: false,
    domains: ["sandbox.router.inds.space"],
    observability: {
      enabled: true,
      logs: {
        enabled: true,
        headSamplingRate: 1,
      },
      traces: {
        enabled: true,
        headSamplingRate: 0.1,
      },
    },
    env: {
      PUBLIC_BASE_URL: bindings.text("https://sandbox.router.inds.space"),
      DEFAULT_PROVIDER: bindings.text("freestyle"),
      ACCESS_TEAM_DOMAIN: bindings.text("https://internetfirewall.cloudflareaccess.com"),
      ACCESS_AUD: bindings.text(
        "238dc2c96581a57eeeab84816a8135abf6a1a44d5ef90d833374ba25e5fae552",
      ),
      ACCESS_SERVICE_TOKEN_CNS: bindings.text("12d2c022651c6f7480ef0b5d5d3d5320.access"),
      DB: bindings.d1({
        name: "sandbox-router-db",
        id: "8027776d-a9ce-4822-b727-bac53a307787",
      }),
      // Secrets are managed outside source via `cf workers secrets update`.
      ACCESS_OWNER_EMAIL: bindings.secret(),
    },
  },
});
