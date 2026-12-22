export interface Env {
  DB: D1Database;
  PUBLIC_BASE_URL?: string;
  DEFAULT_PROVIDER?: string;
  ENABLE_MEMORY_PROVIDER?: string;

  // Cloudflare Access verification
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  ACCESS_OWNER_EMAIL?: string;
  ACCESS_SERVICE_TOKEN_CNS?: string;

  // Local development only (never enable in production)
  ALLOW_DEV_AUTH?: string;
  DEV_BEARER_TOKEN?: string;

  // Provider API credentials (Cloudflare Worker secrets)
  FREESTYLE_API_KEY?: string;
  FREESTYLE_BASE_URL?: string;
  AGENT37_API_KEY?: string;
  AGENT37_API_URL?: string;
  E2B_API_KEY?: string;
  E2B_API_URL?: string;
  DAYTONA_API_KEY?: string;
  DAYTONA_BASE_URL?: string;
  BOAT_API_KEY?: string;
  BOAT_BASE_URL?: string;
  SUPERSERVE_API_KEY?: string;
  SUPERSERVE_BASE_URL?: string;
  INSTABOX_API_KEY?: string;
  INSTABOX_API_URL?: string;
  MARITIME_API_KEY?: string;
  MARITIME_API_URL?: string;
  STYNE_API_KEY?: string;
  STYNE_API_URL?: string;
  BUDDY_TOKEN?: string;
  BUDDY_WORKSPACE?: string;
  BUDDY_PROJECT?: string;
  BUDDY_API_URL?: string;
  SANDBOXER_API_KEY?: string;
  SANDBOXER_BASE_URL?: string;
}

export interface AuthIdentity {
  subject: string;
  email?: string;
  serviceToken?: string;
  method: "access_jwt" | "access_oauth" | "dev_bearer";
  expiresAt?: number;
}
