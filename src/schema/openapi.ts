import { OPERATIONS, SERVICE_NAME, SERVICE_VERSION, zodToJsonSchema } from "./index.js";

export function buildOpenApiSpec(baseUrl: string): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};

  paths["/health"] = {
    get: {
      operationId: "health",
      summary: "Service health probe",
      responses: {
        "200": { description: "Healthy" },
      },
    },
  };

  paths["/schema"] = {
    get: {
      operationId: "get_schema",
      summary: "Unified operation and JSON Schema document",
      responses: { "200": { description: "Schema catalog" } },
    },
  };

  paths["/v1/rpc"] = {
    post: {
      operationId: "rpc",
      summary: "Invoke any sandbox-router operation by name",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["operation"],
              properties: {
                operation: { type: "string", enum: OPERATIONS.map((o) => o.name) },
                input: { type: "object", additionalProperties: true },
              },
            },
          },
        },
      },
      responses: {
        "200": { description: "Operation result" },
        "400": { description: "Validation or provider error" },
        "401": { description: "Cloudflare Access authentication required" },
      },
    },
  };

  for (const op of OPERATIONS) {
    const schema = zodToJsonSchema(op.inputSchema);
    const props = (schema.properties as Record<string, unknown>) ?? {};
    const requiredSet = new Set((schema.required as string[]) ?? []);
    const pathParams = [...op.path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!);

    const parameters: Array<Record<string, unknown>> = [];
    for (const p of pathParams) {
      parameters.push({
        name: p,
        in: "path",
        required: true,
        schema: props[p] ?? { type: "string" },
      });
    }

    const operationObj: Record<string, unknown> = {
      operationId: op.name,
      summary: op.summary,
      description: op.description,
      responses: {
        "200": { description: "Success" },
        "400": { description: "Invalid input or unsupported capability" },
        "401": { description: "Unauthorized" },
      },
    };

    if (op.method === "GET" || op.method === "DELETE") {
      for (const [key, propSchema] of Object.entries(props)) {
        if (pathParams.includes(key)) continue;
        parameters.push({
          name: key,
          in: "query",
          required: requiredSet.has(key),
          schema: propSchema,
        });
      }
    } else {
      const bodyProps: Record<string, unknown> = {};
      const bodyReq: string[] = [];
      for (const [key, propSchema] of Object.entries(props)) {
        if (pathParams.includes(key)) continue;
        bodyProps[key] = propSchema;
        if (requiredSet.has(key)) bodyReq.push(key);
      }
      if (Object.keys(bodyProps).length > 0) {
        operationObj.requestBody = {
          required: bodyReq.length > 0,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: bodyProps,
                ...(bodyReq.length > 0 ? { required: bodyReq } : {}),
                additionalProperties: false,
              },
            },
          },
        };
      }
    }

    if (parameters.length > 0) operationObj.parameters = parameters;
    const methodLower = op.method.toLowerCase();
    paths[op.path] = { ...(paths[op.path] ?? {}), [methodLower]: operationObj };
  }

  return {
    openapi: "3.1.0",
    info: {
      title: `${SERVICE_NAME} API`,
      version: SERVICE_VERSION,
      description:
        "Unified sandbox router on Cloudflare Workers powered by @opencoredev/sandbox-sdk. Exposes one schema across REST API, MCP (/mcp), and CLI.",
    },
    servers: [{ url: baseUrl }],
    components: {
      securitySchemes: {
        cfAccessJwt: {
          type: "apiKey",
          in: "header",
          name: "Cf-Access-Jwt-Assertion",
        },
        cfAccessServiceTokenId: {
          type: "apiKey",
          in: "header",
          name: "CF-Access-Client-Id",
        },
        cfAccessServiceTokenSecret: {
          type: "apiKey",
          in: "header",
          name: "CF-Access-Client-Secret",
        },
        oauthBearer: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
        },
      },
    },
    security: [{ cfAccessJwt: [] }, { oauthBearer: [] }],
    paths,
  };
}
