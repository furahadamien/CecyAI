import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { generateReport, parseDays, reportOptions } from "./report";

const DASHBOARD_DIR = path.resolve(__dirname, "../../analytics/dashboard");
const STATIC_FILES: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/styles.css": { file: "styles.css", type: "text/css; charset=utf-8" },
};

const options = reportOptions(process.argv.slice(2));
const allowedHosts = new Set([`localhost:${options.port}`, `127.0.0.1:${options.port}`]);
let refreshing: Promise<unknown> | undefined;

function send(response: ServerResponse, status: number, body: string | Buffer, type = "application/json") {
  response.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'self'; style-src 'self'; script-src 'self'",
  });
  response.end(body);
}

function error(response: ServerResponse, status: number, message: string) {
  send(response, status, JSON.stringify({ error: message }));
}

async function handle(request: IncomingMessage, response: ServerResponse) {
  // Blocks DNS-rebinding pages from reading local telemetry through this server.
  if (!allowedHosts.has(request.headers.host ?? "")) {
    return error(response, 403, "Forbidden host");
  }
  const url = new URL(request.url ?? "/", `http://${request.headers.host}`);

  if (request.method === "GET" && STATIC_FILES[url.pathname]) {
    const { file, type } = STATIC_FILES[url.pathname];
    return send(response, 200, await readFile(path.join(DASHBOARD_DIR, file)), type);
  }

  if (request.method === "GET" && url.pathname === "/api/config") {
    return send(response, 200, JSON.stringify({ defaultDays: options.days }));
  }

  if (request.method === "GET" && url.pathname === "/api/report") {
    try {
      return send(response, 200, await readFile(options.output));
    } catch {
      return error(response, 404, "No report yet. Refresh to generate one.");
    }
  }

  if (request.method === "POST" && url.pathname === "/api/refresh") {
    // A custom header forces a CORS preflight, so other sites cannot trigger refreshes.
    if (request.headers["x-cecy-dashboard"] !== "1") {
      return error(response, 403, "Missing dashboard header");
    }
    if (refreshing) {
      return error(response, 409, "A refresh is already running");
    }
    let days: number;
    try {
      days = parseDays(url.searchParams.get("days") ?? undefined, options.days);
    } catch (failure) {
      return error(response, 400, failure instanceof Error ? failure.message : "Invalid days");
    }
    try {
      refreshing = generateReport({ ...options, days });
      return send(response, 200, JSON.stringify(await refreshing));
    } catch (failure) {
      return error(response, 500, failure instanceof Error ? failure.message : "Refresh failed");
    } finally {
      refreshing = undefined;
    }
  }

  return error(response, 404, "Not found");
}

createServer((request, response) => {
  handle(request, response).catch(() => error(response, 500, "Internal error"));
}).listen(options.port, "127.0.0.1", () => {
  console.log(`Cecy telemetry dashboard: http://localhost:${options.port}`);
});
