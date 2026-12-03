import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { buildReport, reportWindow, type TelemetryReport } from "./metrics";
import { createTelemetrySource, type AuthMode, type SourceOptions } from "./telemetrySource";

export const DEFAULT_OUTPUT = path.resolve(__dirname, "../../analytics/output/report.json");
const DEFAULT_ACCOUNT = "cecyrgaf28";
const DEFAULT_SUBSCRIPTION = "ebaccba8-c067-4eec-8cdf-778060822e83";
export const DEFAULT_DAYS = 60;

export interface ReportOptions extends SourceOptions {
  days: number;
  output: string;
}

export function parseDays(value: string | undefined, fallback = DEFAULT_DAYS): number {
  const days = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    throw new Error("--days must be a whole number from 1 to 365");
  }
  return days;
}

export function reportOptions(argv: string[]): ReportOptions & { port: number } {
  const { values } = parseArgs({
    args: argv,
    options: {
      days: { type: "string" },
      output: { type: "string" },
      account: { type: "string" },
      subscription: { type: "string" },
      auth: { type: "string" },
      port: { type: "string" },
      "users-table": { type: "string" },
    },
  });
  const auth = (values.auth ?? "auto") as AuthMode;
  if (!["auto", "login", "key"].includes(auth)) {
    throw new Error("--auth must be auto, login or key");
  }
  const port = Number(values.port ?? process.env.DASHBOARD_PORT ?? 4280);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("--port must be a valid port number");
  }
  return {
    days: parseDays(values.days ?? process.env.ANALYTICS_DAYS),
    output: path.resolve(values.output ?? DEFAULT_OUTPUT),
    account: values.account ?? process.env.TELEMETRY_STORAGE_ACCOUNT ?? DEFAULT_ACCOUNT,
    subscription: values.subscription ?? process.env.TELEMETRY_SUBSCRIPTION ?? DEFAULT_SUBSCRIPTION,
    auth,
    tablePrefix: process.env.TELEMETRY_TABLE_PREFIX ?? "CecyTelemetry",
    usersTable: values["users-table"] ?? process.env.USER_REGISTRY_TABLE_NAME ?? "CecyUsers",
    connectionString: process.env.TELEMETRY_STORAGE_CONNECTION,
    port,
  };
}

export async function generateReport(options: ReportOptions): Promise<TelemetryReport> {
  const source = await createTelemetrySource(options);
  const window = reportWindow(options.days);
  const report = buildReport(await source.read(window), window);
  await mkdir(path.dirname(options.output), { recursive: true });
  await writeFile(options.output, `${JSON.stringify(report, null, 2)}\n`);
  console.error(`Read telemetry using ${source.auth} auth; wrote ${options.output}`);
  return report;
}

function percent(value: number | null): string {
  return value === null ? "n/a" : `${Math.round(value * 100)}%`;
}

function printSummary(report: TelemetryReport) {
  const { overview, sessions, onboarding, ai, dailyInsights, users } = report;
  const lines = [
    `Telemetry ${report.window.from} to ${report.window.to} (${report.window.days} days)`,
    `Registered users: ${users.total} total (${users.active} active, ${users.inactive} deactivated), ${users.newInWindow} signed up in window (${users.growth === null ? "no prior period" : `${users.growth >= 0 ? "+" : ""}${percent(users.growth)} vs previous`})`,
    `Installs: ${overview.totalInstalls} total, ${overview.newInstalls} new, ${overview.activeInstalls} active`,
    `Active installs: ${overview.latestDau} today, ${overview.averageDau.toFixed(1)} avg daily, ${overview.wau} weekly, ${overview.mau} monthly (stickiness ${percent(overview.stickiness)})`,
    `Sessions: ${sessions.started}, median ${sessions.durationSeconds?.median ?? "n/a"}s`,
    `Onboarding completion: ${percent(onboarding.completionRate)} of ${onboarding.started} who started`,
    `AI: ${ai.requests} requests, ${percent(ai.successRate)} success, median ${ai.latencyMs?.median ?? "n/a"} ms`,
    `Daily insights: ${dailyInsights.views} views, ${percent(dailyInsights.readyRate)} ready when opened`,
    `Top screens: ${report.screens.slice(0, 5).map((screen) => `${screen.value} (${screen.count})`).join(", ")}`,
  ];
  console.log(lines.join("\n"));
}

if (require.main === module) {
  generateReport(reportOptions(process.argv.slice(2)))
    .then(printSummary)
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
