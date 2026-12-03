export type Scalar = string | number | boolean;

export interface EventRow {
  day: string;
  installId: string;
  name: string;
  screen: string;
  properties: Record<string, Scalar>;
}

export interface DailyRow {
  day: string;
  installId: string;
  eventCount: number;
  sessionCount: number;
  screenViewCount: number;
}

export interface InstallRow {
  installId: string;
  installDay: string;
  lastSeenDay: string;
  daysSinceInstallAtLastSeen: number;
  activeDays: number;
  totalEvents: number;
  totalSessions: number;
  appVersion: string;
  osVersion: string;
  deviceFamily: string;
  deviceModel: string;
  language: string;
  region: string;
  milestones: Record<string, string>;
  state: Record<string, Scalar>;
}

export interface UserRow {
  displayName: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface TelemetryRows {
  events: EventRow[];
  daily: DailyRow[];
  installs: InstallRow[];
  users: UserRow[];
}

export interface ReportWindow {
  from: string;
  to: string;
  days: number;
}

export interface Count {
  value: string;
  count: number;
  installs: number;
}

export interface NumericSummary {
  count: number;
  median: number;
  p90: number;
  mean: number;
}

export interface RetentionPoint {
  day: number;
  eligible: number;
  retained: number;
  rate: number | null;
}

export type PropertySummary =
  | { key: string; kind: "categorical"; values: Count[] }
  | { key: string; kind: "numeric"; summary: NumericSummary };

export interface TelemetryReport {
  schemaVersion: 3;
  generatedAt: string;
  window: ReportWindow;
  users: {
    total: number;
    active: number;
    inactive: number;
    newInWindow: number;
    newInPreviousWindow: number;
    growth: number | null;
    deactivatedInWindow: number;
    updatedAfterSignup: number;
    daysToDeactivation: NumericSummary | null;
    signupWeekday: Count[];
    daily: Array<{ day: string; signups: number; deactivations: number; totalUsers: number }>;
    list: Array<{ displayName: string; status: string; createdAt: string; deactivatedAt: string | null }>;
  };
  installsByRegion: Array<{ region: string; installs: number; newInWindow: number; activeInWindow: number }>;
  overview: {
    totalInstalls: number;
    newInstalls: number;
    activeInstalls: number;
    events: number;
    sessions: number;
    latestDau: number;
    averageDau: number;
    wau: number;
    mau: number;
    stickiness: number | null;
  };
  daily: Array<{
    day: string;
    activeInstalls: number;
    newInstalls: number;
    events: number;
    sessions: number;
    screenViews: number;
  }>;
  sessions: {
    started: number;
    ended: number;
    durationSeconds: NumericSummary | null;
    screenViews: NumericSummary | null;
    perActiveDay: number | null;
  };
  retention: {
    days: number[];
    cohorts: Array<{ cohort: string; installs: number; points: RetentionPoint[] }>;
  };
  funnel: Array<{ step: string; label: string; installs: number; rate: number | null }>;
  onboarding: {
    started: number;
    completed: number;
    completionRate: number | null;
    stepErrors: Count[];
  };
  ai: {
    requests: number;
    byTask: Count[];
    byTrigger: Count[];
    outcomes: Count[];
    successRate: number | null;
    latencyMs: NumericSummary | null;
  };
  dailyInsights: {
    views: number;
    readyRate: number | null;
    bySource: Count[];
    refreshCapped: number;
  };
  records: {
    saved: Count[];
    dayOffset: Count[];
    failed: Count[];
    deleted: Count[];
  };
  screens: Count[];
  events: Count[];
  userState: Array<{ key: string; values: Count[] }>;
  breakdowns: Record<BreakdownKey, Count[]>;
  eventProperties: Array<{ event: string; count: number; properties: PropertySummary[] }>;
}

type BreakdownKey = "appVersion" | "osVersion" | "deviceFamily" | "deviceModel" | "language" | "region";

const RETENTION_DAYS = [1, 7, 14, 30];
const MAX_COHORTS = 12;
const DAY_MS = 86_400_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const FUNNEL_STEPS: ReadonlyArray<[string, string]> = [
  ["onboarding_started", "Started onboarding"],
  ["onboarding_completed", "Completed onboarding"],
  ["first_record_saved", "Saved first record"],
  ["ai_enabled", "Enabled AI"],
  ["daily_insights_viewed", "Viewed daily insights"],
];

const BREAKDOWN_KEYS: BreakdownKey[] = [
  "appVersion",
  "osVersion",
  "deviceFamily",
  "deviceModel",
  "language",
  "region",
];

export function dayDiff(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function reportWindow(days: number, now: Date = new Date()): ReportWindow {
  const to = now.toISOString().slice(0, 10);
  return { from: addDays(to, -(days - 1)), to, days };
}

function weekStart(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

export function summarize(values: number[]): NumericSummary | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  // Nearest-rank percentile.
  const rank = (p: number) => sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
  return {
    count: sorted.length,
    median: rank(50),
    p90: rank(90),
    mean: sorted.reduce((sum, value) => sum + value, 0) / sorted.length,
  };
}

function countBy<T>(items: T[], value: (item: T) => Scalar | undefined, install: (item: T) => string): Count[] {
  const counts = new Map<string, { count: number; installs: Set<string> }>();
  for (const item of items) {
    const raw = value(item);
    if (raw === undefined || raw === "") {
      continue;
    }
    const key = String(raw);
    const entry = counts.get(key) ?? { count: 0, installs: new Set<string>() };
    entry.count += 1;
    entry.installs.add(install(item));
    counts.set(key, entry);
  }
  return [...counts]
    .map(([value, entry]) => ({ value, count: entry.count, installs: entry.installs.size }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

function eventCounts(events: EventRow[], name: string, property: string): Count[] {
  return countBy(
    events.filter((event) => event.name === name),
    (event) => event.properties[property],
    (event) => event.installId,
  );
}

function numericProperty(events: EventRow[], name: string, property: string): number[] {
  return events
    .filter((event) => event.name === name)
    .map((event) => event.properties[property])
    .filter((value): value is number => typeof value === "number");
}

function propertySummaries(events: EventRow[]): TelemetryReport["eventProperties"] {
  const byName = new Map<string, EventRow[]>();
  for (const event of events) {
    byName.set(event.name, [...(byName.get(event.name) ?? []), event]);
  }
  return [...byName]
    .map(([event, rows]) => {
      const keys = [...new Set(rows.flatMap((row) => Object.keys(row.properties)))].sort();
      const properties = keys.map((key): PropertySummary => {
        const values = rows.map((row) => row.properties[key]).filter((value) => value !== undefined);
        if (values.every((value) => typeof value === "number")) {
          return { key, kind: "numeric", summary: summarize(values as number[]) as NumericSummary };
        }
        return {
          key,
          kind: "categorical",
          values: countBy(rows, (row) => row.properties[key], (row) => row.installId),
        };
      });
      return { event, count: rows.length, properties };
    })
    .sort((a, b) => b.count - a.count);
}

function userMetrics(users: UserRow[], window: ReportWindow): TelemetryReport["users"] {
  const created = users
    .filter((user) => user.createdAt)
    .map((user, index) => ({ ...user, key: String(index), day: user.createdAt.slice(0, 10) }));
  const inactive = created.filter((user) => user.status === "inactive");
  // markInactive stamps updatedAt, so it is the deactivation time for inactive users.
  const deactivationDay = (user: UserRow) => user.updatedAt.slice(0, 10);
  const previousFrom = addDays(window.from, -window.days);
  const newInWindow = created.filter((user) => user.day >= window.from && user.day <= window.to).length;
  const newInPreviousWindow = created.filter((user) => user.day >= previousFrom && user.day < window.from).length;

  const daily: TelemetryReport["users"]["daily"] = [];
  for (let offset = 0; offset < window.days; offset += 1) {
    const day = addDays(window.from, offset);
    daily.push({
      day,
      signups: created.filter((user) => user.day === day).length,
      deactivations: inactive.filter((user) => deactivationDay(user) === day).length,
      totalUsers: created.filter((user) => user.day <= day).length,
    });
  }

  return {
    total: created.length,
    active: created.filter((user) => user.status === "active").length,
    inactive: inactive.length,
    newInWindow,
    newInPreviousWindow,
    growth: newInPreviousWindow > 0 ? newInWindow / newInPreviousWindow - 1 : null,
    deactivatedInWindow: inactive.filter((user) => {
      const day = deactivationDay(user);
      return day >= window.from && day <= window.to;
    }).length,
    updatedAfterSignup: created.filter((user) => user.status === "active" && user.updatedAt > user.createdAt).length,
    daysToDeactivation: summarize(inactive.map((user) => dayDiff(user.day, deactivationDay(user)))),
    signupWeekday: countBy(
      created.filter((user) => user.day >= window.from && user.day <= window.to),
      (user) => WEEKDAYS[new Date(`${user.day}T00:00:00Z`).getUTCDay()],
      (user) => user.key,
    ),
    daily,
    list: created
      .map((user) => ({
        displayName: user.displayName,
        status: user.status,
        createdAt: user.createdAt,
        deactivatedAt: user.status === "inactive" ? user.updatedAt : null,
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  };
}

function installsByRegion(
  installs: InstallRow[],
  isNew: (install: InstallRow) => boolean,
  activeIds: Set<string>,
): TelemetryReport["installsByRegion"] {
  const regions = new Map<string, TelemetryReport["installsByRegion"][number]>();
  for (const install of installs) {
    const region = install.region.toUpperCase() || "unknown";
    const entry = regions.get(region) ?? { region, installs: 0, newInWindow: 0, activeInWindow: 0 };
    entry.installs += 1;
    entry.newInWindow += isNew(install) ? 1 : 0;
    entry.activeInWindow += activeIds.has(install.installId) ? 1 : 0;
    regions.set(region, entry);
  }
  return [...regions.values()].sort((a, b) => b.installs - a.installs || a.region.localeCompare(b.region));
}

export function buildReport(
  rows: TelemetryRows,
  window: ReportWindow,
  generatedAt: Date = new Date(),
): TelemetryReport {
  const inWindow = (day: string) => day >= window.from && day <= window.to;
  const events = rows.events.filter((event) => inWindow(event.day));
  const daily = rows.daily.filter((row) => inWindow(row.day));
  const newInstalls = rows.installs.filter((install) => inWindow(install.installDay));
  const activeIds = new Set(daily.map((row) => row.installId));
  const activeInstalls = rows.installs.filter((install) => activeIds.has(install.installId));

  const series: TelemetryReport["daily"] = [];
  for (let offset = 0; offset < window.days; offset += 1) {
    const day = addDays(window.from, offset);
    const rowsForDay = daily.filter((row) => row.day === day);
    series.push({
      day,
      activeInstalls: new Set(rowsForDay.map((row) => row.installId)).size,
      newInstalls: newInstalls.filter((install) => install.installDay === day).length,
      events: rowsForDay.reduce((sum, row) => sum + row.eventCount, 0),
      sessions: rowsForDay.reduce((sum, row) => sum + row.sessionCount, 0),
      screenViews: rowsForDay.reduce((sum, row) => sum + row.screenViewCount, 0),
    });
  }
  const uniqueSince = (days: number) =>
    new Set(daily.filter((row) => dayDiff(row.day, window.to) < days).map((row) => row.installId)).size;
  const monthDays = Math.min(30, window.days);
  const monthSeries = series.slice(-monthDays);
  const averageDau = monthSeries.reduce((sum, day) => sum + day.activeInstalls, 0) / monthSeries.length;
  const mau = uniqueSince(30);

  const cohortGroups = new Map<string, InstallRow[]>();
  for (const install of rows.installs) {
    const cohort = weekStart(install.installDay);
    cohortGroups.set(cohort, [...(cohortGroups.get(cohort) ?? []), install]);
  }
  const cohorts = [...cohortGroups]
    .sort(([a], [b]) => b.localeCompare(a))
    .slice(0, MAX_COHORTS)
    .map(([cohort, installs]) => ({
      cohort,
      installs: installs.length,
      points: RETENTION_DAYS.map((day) => {
        // Rolling retention: still seen on or after day N, among installs old enough to qualify.
        const eligible = installs.filter((install) => dayDiff(install.installDay, window.to) >= day);
        const retained = eligible.filter((install) => install.daysSinceInstallAtLastSeen >= day).length;
        return { day, eligible: eligible.length, retained, rate: ratio(retained, eligible.length) };
      }),
    }));

  const withMilestone = (step: string) => newInstalls.filter((install) => step in install.milestones);
  const funnel = [
    { step: "installed", label: "Installed", installs: newInstalls.length, rate: newInstalls.length ? 1 : null },
    ...FUNNEL_STEPS.map(([step, label]) => {
      const installs = withMilestone(step).length;
      return { step, label, installs, rate: ratio(installs, newInstalls.length) };
    }),
  ];
  const started = withMilestone("onboarding_started");

  const aiResults = events.filter((event) => event.name === "ai_result");
  const insightViews = events.filter((event) => event.name === "daily_insights_viewed");
  const readyKnown = insightViews.filter((event) => typeof event.properties.ready === "boolean");

  const stateKeys = [...new Set(activeInstalls.flatMap((install) => Object.keys(install.state)))].sort();

  return {
    schemaVersion: 3,
    generatedAt: generatedAt.toISOString(),
    window,
    users: userMetrics(rows.users, window),
    installsByRegion: installsByRegion(rows.installs, (install) => inWindow(install.installDay), activeIds),
    overview: {
      totalInstalls: rows.installs.length,
      newInstalls: newInstalls.length,
      activeInstalls: activeIds.size,
      events: events.length,
      sessions: events.filter((event) => event.name === "session_start").length,
      latestDau: series[series.length - 1]?.activeInstalls ?? 0,
      averageDau,
      wau: uniqueSince(7),
      mau,
      stickiness: ratio(averageDau, mau),
    },
    daily: series,
    sessions: {
      started: events.filter((event) => event.name === "session_start").length,
      ended: events.filter((event) => event.name === "session_end").length,
      durationSeconds: summarize(numericProperty(events, "session_end", "duration_s")),
      screenViews: summarize(numericProperty(events, "session_end", "screen_views")),
      perActiveDay: ratio(
        daily.reduce((sum, row) => sum + row.sessionCount, 0),
        daily.length,
      ),
    },
    retention: { days: RETENTION_DAYS, cohorts },
    funnel,
    onboarding: {
      started: started.length,
      completed: withMilestone("onboarding_completed").length,
      completionRate: ratio(
        started.filter((install) => "onboarding_completed" in install.milestones).length,
        started.length,
      ),
      stepErrors: eventCounts(events, "onboarding_step_error", "step"),
    },
    ai: {
      requests: events.filter((event) => event.name === "ai_requested").length,
      byTask: eventCounts(events, "ai_requested", "task"),
      byTrigger: eventCounts(events, "ai_requested", "trigger"),
      outcomes: eventCounts(events, "ai_result", "outcome"),
      successRate: ratio(
        aiResults.filter((event) => event.properties.outcome === "success").length,
        aiResults.length,
      ),
      latencyMs: summarize(numericProperty(events, "ai_result", "latency_ms")),
    },
    dailyInsights: {
      views: insightViews.length,
      readyRate: ratio(readyKnown.filter((event) => event.properties.ready === true).length, readyKnown.length),
      bySource: eventCounts(events, "daily_insights_viewed", "source"),
      refreshCapped: events.filter((event) => event.name === "daily_insights_refresh_capped").length,
    },
    records: {
      saved: eventCounts(events, "record_saved", "type"),
      dayOffset: eventCounts(events, "record_saved", "day_offset"),
      failed: eventCounts(events, "record_save_failed", "type"),
      deleted: eventCounts(events, "record_deleted", "type"),
    },
    screens: countBy(
      events.filter((event) => event.name === "screen_view"),
      (event) => event.screen,
      (event) => event.installId,
    ),
    events: countBy(events, (event) => event.name, (event) => event.installId),
    userState: stateKeys.map((key) => ({
      key,
      values: countBy(activeInstalls, (install) => install.state[key], (install) => install.installId),
    })),
    breakdowns: Object.fromEntries(
      BREAKDOWN_KEYS.map((key) => [
        key,
        countBy(activeInstalls, (install) => install[key], (install) => install.installId),
      ]),
    ) as Record<BreakdownKey, Count[]>,
    eventProperties: propertySummaries(events),
  };
}
