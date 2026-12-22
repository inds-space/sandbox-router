# sandbox-router

Unified sandbox router hosted on **Cloudflare Workers**, powered by [`@opencoredev/sandbox-sdk`](https://sandbox-sdk.app) and protected by **Cloudflare Access**.

One schema drives every surface:
- **HTTP API** (`/v1/*` and `/v1/rpc`)
- **Remote MCP Server** (`/mcp`, stateless Streamable HTTP)
- **CLI** (`sandbox-router`)
- **Machine-readable Schema** (`/schema` and `/openapi.json`)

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

```bash
sandbox-router setup \
  --url https://sandbox.router.inds.space \
  --cf-client-id "$CF_ACCESS_CLIENT_ID" \
  --cf-client-secret "$CF_ACCESS_CLIENT_SECRET"

sandbox-router doctor
sandbox-router providers
sandbox-router default set freestyle

# Run on default provider
sandbox-router exec -- "uname -a"

# Override provider for a single request
sandbox-router exec --provider agent37 -- "python3 --version"

# Persistent keyed sandbox
sandbox-router create --key dev-box --provider freestyle
sandbox-router write dev-box hello.py --content "print('hi')"
sandbox-router exec --sandbox dev-box -- "python3 hello.py"
sandbox-router destroy dev-box
```

## MCP Configuration

```json
{
  "mcpServers": {
    "sandbox-router": {
      "url": "https://sandbox.router.inds.space/mcp"
    }
  }
}
```

Enable **Managed OAuth + Dynamic Client Registration** on the Cloudflare Access application protecting `/mcp`, or pass `CF-Access-Client-Id` + `CF-Access-Client-Secret` service-token headers for headless clients.

## Deploying to Cloudflare Workers

Configured with `cloudflare.config.ts`, `vite.config.ts` (`@cloudflare/vite-plugin`), and the `cf` CLI:

1. Create a D1 database (`cf d1 create --name sandbox-router-db`) and set its `id` in `cloudflare.config.ts`.
2. Apply `migrations/0001_init.sql` (`cf d1 query <database-id> --file migrations/0001_init.sql`).
3. Configure Cloudflare Access variables in `cloudflare.config.ts` and upload secrets with `cf workers secrets update` (`ACCESS_OWNER_EMAIL`, `FREESTYLE_API_KEY`, `AGENT37_API_KEY`, etc.).
4. Deploy via Cloudflare Workers Builds or `cf deploy`.

## License

MIT
