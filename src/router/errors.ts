import { SandboxError } from "@opencoredev/sandbox-sdk";
import { ZodError } from "zod";

export class RouterError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "RouterError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function toRouterError(err: unknown): RouterError {
  if (err instanceof RouterError) return err;
  if (err instanceof ZodError) {
    return new RouterError(400, "invalid_input", "Request validation failed.", {
      issues: err.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    });
  }
  if (err instanceof SandboxError) {
    const statusMap: Record<string, number> = {
      invalid: 400,
      auth: 502,
      not_found: 404,
      conflict: 409,
      rate_limited: 429,
      timeout: 504,
      unsupported: 400,
      port_not_ready: 503,
    };
    return new RouterError(
      statusMap[err.code] ?? 502,
      `sandbox_${err.code}`,
      err.message,
      { sdkCode: err.code },
    );
  }
  const message = err instanceof Error ? err.message : String(err);
  return new RouterError(500, "internal_error", message);
}
