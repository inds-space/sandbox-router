import type { AuthIdentity, Env } from "../types.js";

type SigningKey = JsonWebKey & { kid?: string; alg?: string; kty?: string };

const jwksCache = new Map<string, { expires: number; keys: SigningKey[] }>();

function base64UrlDecode(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function normalizeTeamOrigin(teamDomain: string): string {
  const trimmed = teamDomain.trim().replace(/\/+$/, "");
  return trimmed.startsWith("https://") ? trimmed : `https://${trimmed}`;
}

async function fetchSigningKeys(issuer: string, forceRefresh = false): Promise<SigningKey[]> {
  const cached = jwksCache.get(issuer);
  if (!forceRefresh && cached && cached.expires > Date.now()) {
    return cached.keys;
  }
  const response = await fetch(`${issuer}/cdn-cgi/access/certs`, {
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    throw new Error(`Unable to fetch Cloudflare Access JWKS (${response.status})`);
  }
  const data = (await response.json()) as { keys?: SigningKey[] };
  if (!Array.isArray(data.keys)) {
    throw new Error("Invalid Cloudflare Access JWKS response");
  }
  jwksCache.set(issuer, { expires: Date.now() + 300_000, keys: data.keys });
  return data.keys;
}

export function clearJwksCache(): void {
  jwksCache.clear();
}

async function verifyJwt(
  token: string,
  env: Env,
  method: "access_jwt" | "access_oauth",
): Promise<AuthIdentity | null> {
  if (!token || token.length > 16384) return null;
  const teamDomain = env.ACCESS_TEAM_DOMAIN?.trim();
  const audiences = (env.ACCESS_AUD ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!teamDomain || audiences.length === 0) return null;

  const issuer = normalizeTeamOrigin(teamDomain);
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[0]!)));
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1]!)));
  } catch {
    return null;
  }

  if (header.alg !== "RS256" || typeof header.kid !== "string") return null;

  const now = Math.floor(Date.now() / 1000);
  const tokenAud = Array.isArray(payload.aud)
    ? payload.aud.filter((a): a is string => typeof a === "string")
    : typeof payload.aud === "string"
      ? [payload.aud]
      : [];

  if (
    payload.iss !== issuer ||
    !audiences.some((aud) => tokenAud.includes(aud)) ||
    typeof payload.exp !== "number" ||
    payload.exp <= now ||
    (payload.nbf !== undefined && (typeof payload.nbf !== "number" || payload.nbf > now + 30)) ||
    (payload.iat !== undefined && (typeof payload.iat !== "number" || payload.iat > now + 60))
  ) {
    return null;
  }

  const email = typeof payload.email === "string" && payload.email.trim() ? payload.email.trim() : undefined;
  const commonName =
    typeof payload.common_name === "string" && payload.common_name.trim()
      ? payload.common_name.trim()
      : undefined;
  const sub = typeof payload.sub === "string" && payload.sub.trim() ? payload.sub.trim() : undefined;

  // Enforce owner email for human sessions; allow Access service tokens (common_name) when authorized.
  if (email) {
    if (env.ACCESS_OWNER_EMAIL && email.toLowerCase() !== env.ACCESS_OWNER_EMAIL.trim().toLowerCase()) {
      return null;
    }
  } else if (commonName) {
    const allowedCns = (env.ACCESS_SERVICE_TOKEN_CNS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (allowedCns.length > 0 && !allowedCns.includes(commonName)) {
      return null;
    }
  } else if (!sub) {
    return null;
  }

  let keys = await fetchSigningKeys(issuer, false);
  let jwk = keys.find(
    (k) => k.kid === header.kid && k.kty === "RSA" && (!k.alg || k.alg === "RS256"),
  );
  if (!jwk) {
    keys = await fetchSigningKeys(issuer, true);
    jwk = keys.find(
      (k) => k.kid === header.kid && k.kty === "RSA" && (!k.alg || k.alg === "RS256"),
    );
  }
  if (!jwk) return null;

  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const verified = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      base64UrlDecode(parts[2]!),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
    if (!verified) return null;
  } catch {
    return null;
  }

  return {
    subject: email ?? (commonName ? `service-token:${commonName}` : sub!),
    ...(email ? { email } : {}),
    ...(commonName ? { serviceToken: commonName } : {}),
    method,
    expiresAt: payload.exp,
  };
}

function cookieValue(request: Request, name: string): string | null {
  const cookie = request.headers.get("cookie");
  if (!cookie) return null;
  for (const part of cookie.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) return trimmed.slice(name.length + 1);
  }
  return null;
}

/**
 * Verify Cloudflare Access authentication for API and MCP requests.
 * Identity headers alone are never trusted; every JWT is cryptographically verified
 * against the Access team's rotating JWKS.
 */
export async function authenticateRequest(
  request: Request,
  env: Env,
): Promise<AuthIdentity | null> {
  // 1. Cloudflare Access injected JWT header (covers human sessions + Service Tokens)
  const accessHeader = request.headers.get("cf-access-jwt-assertion")?.trim();
  if (accessHeader) {
    const id = await verifyJwt(accessHeader, env, "access_jwt");
    if (id) return id;
  }

  // 2. Cloudflare Access cookie (browser sessions)
  const accessCookie = cookieValue(request, "CF_Authorization");
  if (accessCookie) {
    const id = await verifyJwt(accessCookie, env, "access_jwt");
    if (id) return id;
  }

  // 3. Bearer token: Cloudflare Access Managed OAuth JWT (MCP clients) or dev token in local tests
  const auth = request.headers.get("authorization");
  if (auth && /^bearer\s+/i.test(auth)) {
    const token = auth.replace(/^bearer\s+/i, "").trim();
    if (
      env.ALLOW_DEV_AUTH === "true" &&
      env.DEV_BEARER_TOKEN &&
      safeEqual(token, env.DEV_BEARER_TOKEN)
    ) {
      return {
        subject: "dev-local",
        email: env.ACCESS_OWNER_EMAIL || "dev@local",
        method: "dev_bearer",
      };
    }
    const oauthId = await verifyJwt(token, env, "access_oauth");
    if (oauthId) return oauthId;
  }

  return null;
}

export function oauthProtectedResourceMetadata(baseUrl: string, env: Env): Record<string, unknown> {
  const issuer = env.ACCESS_TEAM_DOMAIN ? normalizeTeamOrigin(env.ACCESS_TEAM_DOMAIN) : undefined;
  return {
    resource: `${baseUrl}/mcp`,
    ...(issuer ? { authorization_servers: [issuer] } : {}),
    bearer_methods_supported: ["header"],
    scopes_supported: ["openid", "email", "profile"],
  };
}

export function wwwAuthenticateHeader(baseUrl: string): string {
  return `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`;
}
