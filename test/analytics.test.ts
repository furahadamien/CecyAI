import assert from "node:assert/strict";
import test from "node:test";
import {
  buildReport,
  reportWindow,
  summarize,
  type DailyRow,
  type EventRow,
  type InstallRow,
} from "../analytics/metrics";
import { toDailyRow, toEventRow, toInstallRow, toUserRow } from "../analytics/telemetrySource";

const NOW = new Date("2026-12-03T15:00:00.000Z");
const WINDOW = reportWindow(30, NOW);

function install(id: string, installDay: string, overrides: Partial<InstallRow> = {}): InstallRow {
  return {
    installId: id,
    installDay,
    lastSeenDay: installDay,
    daysSinceInstallAtLastSeen: 0,
    activeDays: 1,
    totalEvents: 1,
    totalSessions: 1,
    appVersion: "1.0.7",
    osVersion: "26.1",
    deviceFamily: "iphone",
    deviceModel: "iPhone16,2",
    language: "en",
    region: "US",
    milestones: {},
    state: {},
    ...overrides,
  };
}

function daily(id: string, day: string, sessions = 1): DailyRow {
  return { day, installId: id, eventCount: 3, sessionCount: sessions, screenViewCount: 2 };
}

function event(id: string, day: string, name: string, properties: EventRow["properties"] = {}, screen = ""): EventRow {
  return { day, installId: id, name, screen, properties };
}

test("report window covers the requested days ending today in UTC", () => {
  assert.deepEqual(WINDOW, { from: "2026-11-04", to: "2026-12-03", days: 30 });
});

test("summarize uses nearest-rank median and 90th percentile", () => {
  assert.deepEqual(summarize([5, 1, 3, 2, 4, 10, 9, 8, 7, 6]), { count: 10, median: 5, p90: 9, mean: 5.5 });
  assert.equal(summarize([]), null);
});

test("computes active users, stickiness and a zero-filled daily series", () => {
  const report = buildReport(
    {
      users: [],
      installs: [install("a", "2026-11-20"), install("b", "2026-12-01"), install("c", "2026-10-01")],
      daily: [
        daily("a", "2026-11-20"),
        daily("a", "2026-12-03", 2),
        daily("b", "2026-12-01"),
        daily("c", "2026-10-15"),
      ],
      events: [],
    },
    WINDOW,
    NOW,
  );

  assert.equal(report.daily.length, 30);
  assert.equal(report.daily.find((day) => day.day === "2026-11-21")?.activeInstalls, 0);
  assert.equal(report.overview.totalInstalls, 3);
  assert.equal(report.overview.newInstalls, 2);
  assert.equal(report.overview.activeInstalls, 2);
  assert.equal(report.overview.latestDau, 1);
  assert.equal(report.overview.wau, 2);
  assert.equal(report.overview.mau, 2);
  assert.equal(report.overview.averageDau, 0.1);
  assert.equal(report.overview.stickiness, 0.05);
  assert.equal(report.sessions.perActiveDay, 4 / 3);
});

test("rolling retention only counts installs old enough for each day", () => {
  const report = buildReport(
    {
      users: [],
      installs: [
        install("a", "2026-11-23", { daysSinceInstallAtLastSeen: 8 }),
        install("b", "2026-11-24", { daysSinceInstallAtLastSeen: 0 }),
        install("c", "2026-11-29", { daysSinceInstallAtLastSeen: 2 }),
        install("d", "2026-12-02", { daysSinceInstallAtLastSeen: 1 }),
      ],
      daily: [],
      events: [],
    },
    WINDOW,
    NOW,
  );

  const [latest, earlier] = report.retention.cohorts;
  assert.equal(latest.cohort, "2026-11-30");
  assert.deepEqual(latest.points[0], { day: 1, eligible: 1, retained: 1, rate: 1 });
  assert.equal(latest.points[1].rate, null);
  assert.equal(earlier.cohort, "2026-11-23");
  assert.equal(earlier.installs, 3);
  assert.deepEqual(earlier.points[0], { day: 1, eligible: 3, retained: 2, rate: 2 / 3 });
  assert.deepEqual(earlier.points[1], { day: 7, eligible: 2, retained: 1, rate: 0.5 });
  assert.deepEqual(earlier.points[3], { day: 30, eligible: 0, retained: 0, rate: null });
});

test("funnel and onboarding completion use new installs and their milestones", () => {
  const started = { onboarding_started: "2026-11-20T10:00:00.000Z" };
  const report = buildReport(
    {
      users: [],
      installs: [
        install("a", "2026-11-20", { milestones: { ...started, onboarding_completed: "x", ai_enabled: "x" } }),
        install("b", "2026-11-21", { milestones: started }),
        install("c", "2026-11-22", { milestones: { onboarding_completed: "x" } }),
        install("d", "2026-11-23"),
        install("old", "2026-09-01", { milestones: { ...started, onboarding_completed: "x" } }),
      ],
      daily: [],
      events: [],
    },
    WINDOW,
    NOW,
  );

  assert.deepEqual(
    report.funnel.map((step) => [step.step, step.installs, step.rate]),
    [
      ["installed", 4, 1],
      ["onboarding_started", 2, 0.5],
      ["onboarding_completed", 2, 0.5],
      ["first_record_saved", 0, 0],
      ["ai_enabled", 1, 0.25],
      ["daily_insights_viewed", 0, 0],
    ],
  );
  assert.equal(report.onboarding.completionRate, 0.5);
});

test("summarizes AI, insights, records, screens and events in the window only", () => {
  const day = "2026-12-01";
  const report = buildReport(
    {
      users: [],
      installs: [install("a", "2026-11-20"), install("b", "2026-11-25")],
      daily: [daily("a", day), daily("b", day)],
      events: [
        event("a", day, "ai_requested", { task: "daily_insights_v2", trigger: "manual" }),
        event("a", day, "ai_result", { outcome: "success", latency_ms: 6_000 }),
        event("b", day, "ai_result", { outcome: "invalidResponse", latency_ms: 9_000 }),
        event("a", day, "daily_insights_viewed", { source: "popup", ready: true }),
        event("b", day, "daily_insights_viewed", { source: "popup", ready: false }),
        event("b", day, "daily_insights_viewed", { source: "popup", ready: false }),
        event("a", day, "record_saved", { type: "period", day_offset: "today" }),
        event("a", day, "screen_view", {}, "today"),
        event("b", day, "screen_view", {}, "today"),
        event("b", day, "screen_view", {}, "calendar"),
        event("a", day, "session_end", { duration_s: 30, screen_views: 2 }),
        event("a", "2026-10-01", "screen_view", {}, "settings"),
      ],
    },
    WINDOW,
    NOW,
  );

  assert.equal(report.ai.requests, 1);
  assert.equal(report.ai.successRate, 0.5);
  assert.deepEqual(report.ai.latencyMs, { count: 2, median: 6_000, p90: 9_000, mean: 7_500 });
  assert.deepEqual(report.ai.byTrigger, [{ value: "manual", count: 1, installs: 1 }]);
  assert.equal(report.dailyInsights.views, 3);
  assert.equal(report.dailyInsights.readyRate, 1 / 3);
  assert.deepEqual(report.records.saved, [{ value: "period", count: 1, installs: 1 }]);
  assert.deepEqual(report.screens, [
    { value: "today", count: 2, installs: 2 },
    { value: "calendar", count: 1, installs: 1 },
  ]);
  assert.equal(report.events.find((count) => count.value === "screen_view")?.count, 3);
  assert.equal(report.sessions.durationSeconds?.median, 30);

  const results = report.eventProperties.find((entry) => entry.event === "ai_result");
  assert.deepEqual(
    results?.properties.map((property) => [property.key, property.kind]),
    [
      ["latency_ms", "numeric"],
      ["outcome", "categorical"],
    ],
  );
});

test("user state and audience breakdowns cover active installs only", () => {
  const report = buildReport(
    {
      users: [],
      installs: [
        install("a", "2026-11-20", { appVersion: "1.0.7", state: { ai_enabled: true, periods: "2_5" } }),
        install("b", "2026-11-21", { appVersion: "1.0.6", state: { ai_enabled: false } }),
        install("inactive", "2026-11-22", { appVersion: "1.0.4", state: { ai_enabled: true } }),
      ],
      daily: [daily("a", "2026-12-01"), daily("b", "2026-12-02")],
      events: [],
    },
    WINDOW,
    NOW,
  );

  assert.deepEqual(report.userState, [
    {
      key: "ai_enabled",
      values: [
        { value: "false", count: 1, installs: 1 },
        { value: "true", count: 1, installs: 1 },
      ],
    },
    { key: "periods", values: [{ value: "2_5", count: 1, installs: 1 }] },
  ]);
  assert.deepEqual(
    report.breakdowns.appVersion.map((count) => count.value),
    ["1.0.6", "1.0.7"],
  );
});

test("maps table entities to analytics rows", () => {
  const base = { partitionKey: "20261201", rowKey: "a_1", installId: "a" };
  assert.deepEqual(
    toEventRow({ ...base, name: "screen_view", screen: "today", p_previous_screen: "calendar", p_count: 2, other: 1 }),
    { day: "2026-12-01", installId: "a", name: "screen_view", screen: "today", properties: { previous_screen: "calendar", count: 2 } },
  );
  assert.deepEqual(toDailyRow({ ...base, eventCount: 4, sessionCount: 1, screenViewCount: 2 }), {
    day: "2026-12-01",
    installId: "a",
    eventCount: 4,
    sessionCount: 1,
    screenViewCount: 2,
  });
  const row = toInstallRow({
    partitionKey: "202611",
    rowKey: "a",
    installDay: "2026-11-20",
    milestone_ai_enabled: "2026-11-21T00:00:00.000Z",
    s_ai_enabled: true,
    s_periods: "2_5",
    activeDays: 3,
  });
  assert.equal(row.installId, "a");
  assert.equal(row.activeDays, 3);
  assert.deepEqual(row.milestones, { ai_enabled: "2026-11-21T00:00:00.000Z" });
  assert.deepEqual(row.state, { ai_enabled: true, periods: "2_5" });
});

test("summarizes registered users, signups and deactivations", () => {
  const user = (displayName: string, status: string, createdAt: string, updatedAt = createdAt) => ({
    displayName,
    status,
    createdAt,
    updatedAt,
  });
  const report = buildReport(
    {
      users: [
        user("Ada", "active", "2026-10-10T08:00:00.000Z"),
        user("Bea", "active", "2026-11-05T10:00:00.000Z", "2026-11-06T09:00:00.000Z"),
        user("Cy", "inactive", "2026-11-10T10:00:00.000Z", "2026-11-14T12:00:00.000Z"),
        user("Di", "active", "2026-12-03T01:00:00.000Z"),
        user("Ed", "inactive", "2026-09-01T10:00:00.000Z", "2026-10-01T10:00:00.000Z"),
        user("Nobody", "active", ""),
      ],
      installs: [],
      daily: [],
      events: [],
    },
    WINDOW,
    NOW,
  );

  const { daily, list, ...users } = report.users;
  assert.deepEqual(users, {
    total: 5,
    active: 3,
    inactive: 2,
    newInWindow: 3,
    newInPreviousWindow: 1,
    growth: 2,
    deactivatedInWindow: 1,
    updatedAfterSignup: 1,
    daysToDeactivation: { count: 2, median: 4, p90: 30, mean: 17 },
    signupWeekday: [
      { value: "Thursday", count: 2, installs: 2 },
      { value: "Tuesday", count: 1, installs: 1 },
    ],
  });
  assert.equal(daily.length, 30);
  assert.deepEqual(daily[0], { day: "2026-11-04", signups: 0, deactivations: 0, totalUsers: 2 });
  assert.equal(daily.find((day) => day.day === "2026-11-10")?.signups, 1);
  assert.equal(daily.find((day) => day.day === "2026-11-14")?.deactivations, 1);
  assert.equal(daily[daily.length - 1].totalUsers, 5);
  assert.deepEqual(list, [
    { displayName: "Di", status: "active", createdAt: "2026-12-03T01:00:00.000Z", deactivatedAt: null },
    {
      displayName: "Cy",
      status: "inactive",
      createdAt: "2026-11-10T10:00:00.000Z",
      deactivatedAt: "2026-11-14T12:00:00.000Z",
    },
    { displayName: "Bea", status: "active", createdAt: "2026-11-05T10:00:00.000Z", deactivatedAt: null },
    { displayName: "Ada", status: "active", createdAt: "2026-10-10T08:00:00.000Z", deactivatedAt: null },
    {
      displayName: "Ed",
      status: "inactive",
      createdAt: "2026-09-01T10:00:00.000Z",
      deactivatedAt: "2026-10-01T10:00:00.000Z",
    },
  ]);
});

test("counts all, new and active installs by country/region", () => {
  const report = buildReport(
    {
      users: [],
      installs: [
        install("a", "2026-11-20", { region: "US" }),
        install("b", "2026-09-01", { region: "US" }),
        install("c", "2026-11-25", { region: "ca" }),
        install("d", "2026-11-26", { region: "" }),
        install("e", "2026-11-27", { region: "TZ" }),
      ],
      daily: [daily("a", "2026-12-01"), daily("b", "2026-12-01"), daily("d", "2026-12-02")],
      events: [],
    },
    WINDOW,
    NOW,
  );

  assert.deepEqual(report.installsByRegion, [
    { region: "US", installs: 2, newInWindow: 1, activeInWindow: 2 },
    { region: "CA", installs: 1, newInWindow: 1, activeInWindow: 0 },
    { region: "TZ", installs: 1, newInWindow: 1, activeInWindow: 0 },
    { region: "unknown", installs: 1, newInWindow: 1, activeInWindow: 1 },
  ]);
});

test("user rows carry the display name but never the user ID", () => {
  const row = toUserRow({
    partitionKey: "users",
    rowKey: "secret-user-id",
    displayName: "Jane Doe",
    status: "active",
    createdAt: "2026-11-05T10:00:00.000Z",
    updatedAt: "2026-11-05T10:00:00.000Z",
  });
  assert.deepEqual(row, {
    displayName: "Jane Doe",
    status: "active",
    createdAt: "2026-11-05T10:00:00.000Z",
    updatedAt: "2026-11-05T10:00:00.000Z",
  });
  assert.equal(JSON.stringify(row).includes("secret-user-id"), false);
});
