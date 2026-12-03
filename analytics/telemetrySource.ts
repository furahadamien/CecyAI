import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { AzureNamedKeyCredential, odata, TableClient } from "@azure/data-tables";
import type { DailyRow, EventRow, InstallRow, ReportWindow, Scalar, TelemetryRows, UserRow } from "./metrics";

const execFileAsync = promisify(execFile);

export type AuthMode = "auto" | "login" | "key";

export interface SourceOptions {
  account: string;
  subscription?: string;
  auth: AuthMode;
  tablePrefix: string;
  usersTable: string;
  /** Overrides account/auth, e.g. for Azurite or a read-only SAS connection string. */
  connectionString?: string;
}

export interface TelemetrySource {
  auth: "connection-string" | "login" | "key";
  read(window: ReportWindow): Promise<TelemetryRows>;
}

type Entity = Record<string, unknown> & { partitionKey: string; rowKey: string };

const ACCOUNT_PATTERN = /^[a-z0-9]{3,24}$/;

async function az(args: string[], subscription?: string): Promise<string> {
  const { stdout } = await execFileAsync(
    "az",
    [...args, ...(subscription ? ["--subscription", subscription] : []), "--output", "json"],
    { maxBuffer: 1024 * 1024 },
  );
  return stdout;
}

function cliTokenCredential(subscription?: string) {
  return {
    async getToken() {
      const token = JSON.parse(
        await az(["account", "get-access-token", "--resource", "https://storage.azure.com/"], subscription),
      ) as { accessToken: string; expires_on?: number };
      return {
        token: token.accessToken,
        expiresOnTimestamp: token.expires_on ? token.expires_on * 1_000 : Date.now() + 30 * 60_000,
      };
    },
  };
}

function hasStatus(error: unknown, status: number): boolean {
  return typeof error === "object" && error !== null && (error as { statusCode?: unknown }).statusCode === status;
}

function partitionKey(day: string): string {
  return day.replace(/-/g, "");
}

function partitionDay(key: string): string {
  return `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function prefixed(entity: Entity, prefix: string): Record<string, Scalar> {
  const values: Record<string, Scalar> = {};
  for (const [key, value] of Object.entries(entity)) {
    if (key.startsWith(prefix) && ["string", "number", "boolean"].includes(typeof value)) {
      values[key.slice(prefix.length)] = value as Scalar;
    }
  }
  return values;
}

export function toEventRow(entity: Entity): EventRow {
  return {
    day: partitionDay(entity.partitionKey),
    installId: text(entity.installId),
    name: text(entity.name),
    screen: text(entity.screen),
    properties: prefixed(entity, "p_"),
  };
}

export function toDailyRow(entity: Entity): DailyRow {
  return {
    day: partitionDay(entity.partitionKey),
    installId: text(entity.installId) || entity.rowKey,
    eventCount: number(entity.eventCount),
    sessionCount: number(entity.sessionCount),
    screenViewCount: number(entity.screenViewCount),
  };
}

export function toInstallRow(entity: Entity): InstallRow {
  const milestones: Record<string, string> = {};
  for (const [key, value] of Object.entries(prefixed(entity, "milestone_"))) {
    milestones[key] = String(value);
  }
  return {
    installId: text(entity.installId) || entity.rowKey,
    installDay: text(entity.installDay),
    lastSeenDay: text(entity.lastSeenDay),
    daysSinceInstallAtLastSeen: number(entity.daysSinceInstallAtLastSeen),
    activeDays: number(entity.activeDays),
    totalEvents: number(entity.totalEvents),
    totalSessions: number(entity.totalSessions),
    appVersion: text(entity.appVersion),
    osVersion: text(entity.osVersion),
    deviceFamily: text(entity.deviceFamily),
    deviceModel: text(entity.deviceModel),
    language: text(entity.language),
    region: text(entity.region),
    milestones,
    state: prefixed(entity, "s_"),
  };
}

export function toUserRow(entity: Entity): UserRow {
  return {
    displayName: text(entity.displayName),
    status: text(entity.status),
    createdAt: text(entity.createdAt),
    updatedAt: text(entity.updatedAt),
  };
}

async function readAll(client: TableClient, filter?: string, select?: string[]): Promise<Entity[]> {
  const rows: Entity[] = [];
  for await (const entity of client.listEntities<Record<string, unknown>>({ queryOptions: { filter, select } })) {
    rows.push(entity as Entity);
  }
  return rows;
}

function createClients(options: SourceOptions, connect?: (url: string, table: string) => TableClient) {
  const table = (name: string) =>
    options.connectionString
      ? TableClient.fromConnectionString(options.connectionString, name)
      : connect!(`https://${options.account}.table.core.windows.net`, name);
  return {
    events: table(`${options.tablePrefix}Events`),
    daily: table(`${options.tablePrefix}Daily`),
    installs: table(`${options.tablePrefix}Installs`),
    users: table(options.usersTable),
  };
}

async function canRead(client: TableClient): Promise<boolean> {
  try {
    await client.listEntities({ queryOptions: { select: ["PartitionKey"] } }).byPage({ maxPageSize: 1 }).next();
    return true;
  } catch (error) {
    if (hasStatus(error, 403)) {
      return false;
    }
    throw error;
  }
}

export async function createTelemetrySource(options: SourceOptions): Promise<TelemetrySource> {
  let auth: TelemetrySource["auth"];
  let clients: ReturnType<typeof createClients>;

  if (options.connectionString) {
    auth = "connection-string";
    clients = createClients(options);
  } else {
    if (!ACCOUNT_PATTERN.test(options.account)) {
      throw new Error(`Invalid storage account name: ${options.account}`);
    }
    const token = cliTokenCredential(options.subscription);
    clients = createClients(options, (url, table) => new TableClient(url, table, token));
    auth = "login";
    const loginWorks = options.auth !== "key" && (await canRead(clients.installs));
    if (!loginWorks) {
      if (options.auth === "login") {
        throw new Error(
          "Azure login cannot read telemetry tables. Assign 'Storage Table Data Reader' or use --auth key.",
        );
      }
      // The key comes from the signed-in Azure CLI at runtime and is never written to disk.
      const keys = JSON.parse(
        await az(["storage", "account", "keys", "list", "--account-name", options.account], options.subscription),
      ) as Array<{ value: string }>;
      const key = new AzureNamedKeyCredential(options.account, keys[0].value);
      clients = createClients(options, (url, table) => new TableClient(url, table, key));
      auth = "key";
    }
  }

  return {
    auth,
    async read(window) {
      const range = odata`PartitionKey ge ${partitionKey(window.from)} and PartitionKey le ${partitionKey(window.to)}`;
      const [events, daily, installs, users] = await Promise.all([
        readAll(clients.events, range),
        readAll(clients.daily, range),
        readAll(clients.installs),
        // User IDs are not read.
        readAll(clients.users, undefined, ["displayName", "status", "createdAt", "updatedAt"]),
      ]);
      return {
        events: events.map(toEventRow),
        daily: daily.map(toDailyRow),
        installs: installs.map(toInstallRow),
        users: users.map(toUserRow),
      };
    },
  };
}
