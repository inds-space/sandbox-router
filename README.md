# Sandbox Router

Run a command on a disposable machine or reconnect to a named workspace across **11 cloud providers**. One Cloudflare Worker exposes the same operations through a CLI, HTTP and MCP. Agents can switch providers without rewriting their file and execution tools.

[Local quick start](#try-it-locally) · [CLI](#cli-quickstart) · [API](#endpoints) · [Self-host](#deploying-to-cloudflare-workers)

## Try it locally

With Node.js 22+ and Bun installed, inspect the API and run the tests without provisioning a cloud machine. The example email is a local test value.

```bash
git clone https://github.com/inds-space/sandbox-router.git
cd sandbox-router
bun install --ignore-scripts
bun run build:cli
./dist/sandbox-router.mjs schema --local --openapi > openapi.json
ACCESS_OWNER_EMAIL=owner@example.com bun run test
```

## How a request gets routed

1. The [CLI](cli/index.ts), HTTP handlers and MCP tools share [operation definitions](schema/index.ts). The same definitions generate the OpenAPI document.
2. The Worker checks Cloudflare Access credentials and resolves a sandbox ID or key. A named workspace stays with the provider that created it, even after the default changes.
3. The [provider layer](providers/) uses [Sandbox SDK](https://sandbox-sdk.app) to dispatch the request. Providers differ in lifecycle and sizing support. Inspect capabilities before requesting a preview, snapshot or specific machine size.

## Features

- **Switchable default provider** stored in Cloudflare D1 — update live from API, MCP, or CLI without redeploying.
- **Per-request provider override** — pass `provider` on any `create_sandbox` or `exec` call to route that request to a specific backend.
- **Persistent keyed sandboxes** — pass `key` to reconnect to an existing sandbox on whichever provider created it.
- **One-shot ephemeral execution** — call `exec` without a `sandbox` ID to spin up, run, and auto-destroy cleanly.
- **All Cloudflare Workers–compatible HTTP providers from `@opencoredev/sandbox-sdk`**:
  `freestyle`, `agent37`, `e2b`, `daytona`, `boat`, `superserve`, `instabox`, `maritime`, `styne`, `buddy`, `sandboxer` (plus `memory` for local/CI tests).
- **Cloudflare Access security**: verifies RS256 Access JWTs against your team's rotating JWKS (human sessions, Service Tokens, and Cloudflare Access Managed OAuth for MCP clients).

## Endpoints

| Path | Auth | Purpose |
| --- | --- | --- |
| `GET /health` | Public | Health check |
| `GET /schema` | Public | Unified operation & JSON Schema catalog |
| `GET /openapi.json` | Public | OpenAPI 3.1.0 specification |
| `GET /.well-known/oauth-protected-resource` | Public | MCP OAuth discovery metadata |
| `POST /mcp` | Cloudflare Access | Stateless Streamable HTTP MCP server |
| `POST /v1/rpc` | Cloudflare Access | Single-endpoint RPC dispatcher |
| `GET /v1/providers` | Cloudflare Access | List providers, credentials status, capabilities, and default |
| `GET / PUT /v1/config/default-provider` | Cloudflare Access | Read or update active default provider |
| `POST / GET /v1/sandboxes` | Cloudflare Access | Create or list sandboxes |
| `GET / DELETE /v1/sandboxes/:id` | Cloudflare Access | Inspect or destroy a sandbox |
| `POST /v1/exec` | Cloudflare Access | Run a command (existing sandbox or ephemeral one-shot) |
| `POST /v1/sandboxes/:id/files/*` | Cloudflare Access | `read`, `write`, `edit`, `remove`, `list`, `search` |
| `POST /v1/sandboxes/:id/preview\|pause\|resume\|snapshot` | Cloudflare Access | Preview URLs & lifecycle ops |

## CLI Quickstart

Use your own deployment and a Cloudflare Access service token. Supply `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` through your environment. The CLI also supports `SANDBOX_ROUTER_TOKEN` for bearer authentication. The remote examples below can incur provider charges. Choose a fresh key in place of `demo-workspace-01` and only destroy the workspace you just created.

```bash
export SANDBOX_ROUTER_URL="https://sandbox.example.com"
export PATH="$PWD/dist:$PATH"

sandbox-router.mjs doctor
sandbox-router.mjs providers

# Run on default provider
sandbox-router.mjs exec -- "uname -a"

# Override provider for a single request
sandbox-router.mjs exec --provider agent37 -- "python3 --version"

# Persistent keyed sandbox
sandbox-router.mjs create --key demo-workspace-01 --provider freestyle
sandbox-router.mjs write demo-workspace-01 hello.py --content "print('hi')"
sandbox-router.mjs exec --sandbox demo-workspace-01 -- "python3 hello.py"
sandbox-router.mjs destroy demo-workspace-01
```

## MCP Configuration

```json
{
  "mcpServers": {
    "sandbox-router": {
      "url": "https://sandbox.example.com/mcp"
    }
  }
}
```

Enable **Managed OAuth + Dynamic Client Registration** on the Cloudflare Access application protecting `/mcp`, or pass `CF-Access-Client-Id` + `CF-Access-Client-Secret` service-token headers for headless clients.

## Deploying to Cloudflare Workers

Configured with `cloudflare.config.ts`, `vite.config.ts` (`@cloudflare/vite-plugin`), and the `cf` CLI:

Before deploying a fork, replace the example deployment’s host, public base URL, Access team domain and audience. Check the database ID in both `cloudflare.config.ts` and the package scripts. Keep provider keys out of version control.

1. Create a D1 database (`cf d1 create --name sandbox-router-db`) and set its `id` in `cloudflare.config.ts`.
2. Apply `migrations/0001_init.sql` (`cf d1 query <database-id> --file migrations/0001_init.sql`).
3. Configure Cloudflare Access variables in `cloudflare.config.ts` and upload secrets with `cf workers secrets update` (`ACCESS_OWNER_EMAIL`, `FREESTYLE_API_KEY`, `AGENT37_API_KEY`, etc.).
4. Deploy via Cloudflare Workers Builds or `cf deploy`.

## License

MIT
