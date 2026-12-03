"use strict";

const SVG_NS = "http://www.w3.org/2000/svg";
const PRESET_DAYS = ["7", "14", "30", "60", "90", "180", "365"];
let report;
let defaultDays = 60;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}

function svg(tag, attributes) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

function fill(id, ...children) {
  const target = document.getElementById(id);
  target.replaceChildren(...children);
  return target;
}

const number = (value) => (value === null || value === undefined ? "–" : Math.round(value).toLocaleString());
const percent = (value) => (value === null || value === undefined ? "–" : `${Math.round(value * 100)}%`);
const seconds = (value) => {
  if (value === null || value === undefined) return "–";
  return value >= 60 ? `${Math.floor(value / 60)}m ${Math.round(value % 60)}s` : `${Math.round(value)}s`;
};
const millis = (value) => (value === null || value === undefined ? "–" : `${(value / 1000).toFixed(1)}s`);
const regionNames = new Intl.DisplayNames(undefined, { type: "region" });
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function regionName(code) {
  if (!code || code === "unknown") return "Unknown";
  try {
    return regionNames.of(code) ?? code;
  } catch {
    return code;
  }
}

function flag(code) {
  if (!/^[A-Z]{2}$/.test(code)) return "";
  return String.fromCodePoint(...[...code].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65));
}

function formatDate(value) {
  if (!value) return "–";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateTime.format(date);
}
const label = (value) =>
  value
    .replace(/^(\d+)_plus$/, "$1+")
    .replace(/^(\d+)_(\d+)$/, "$1–$2")
    .replace(/_/g, " ");

function kpi(title, value, sub) {
  const card = el("div", "kpi");
  card.append(el("div", "label", title), el("div", "value", value));
  if (sub) card.append(el("div", "sub", sub));
  return card;
}

function stat(title, value) {
  const node = el("div", "stat");
  node.append(el("div", "value", value), el("div", "label", title));
  return node;
}

function stats(...items) {
  const node = el("div", "stats");
  node.append(...items);
  return node;
}

function subhead(text) {
  return el("div", "subhead", text);
}

function empty(text = "No data in this window") {
  return el("p", "empty", text);
}

/** Horizontal bars. `metric` is "count" or "installs"; `total` turns values into a share. */
function bars(counts, { metric = "count", total, limit = 12 } = {}) {
  if (!counts || counts.length === 0) return empty();
  const rows = counts.slice(0, limit);
  const max = Math.max(...rows.map((row) => row[metric]), 1);
  const list = el("div", "bars");
  for (const row of rows) {
    const line = el("div", "bar-row");
    const name = el("div", "name", label(row.value));
    name.title = `${row.value}: ${row.count} events, ${row.installs} installs`;
    const track = el("div", "bar-track");
    const fillBar = el("div", "bar-fill");
    fillBar.style.setProperty("width", `${(row[metric] / max) * 100}%`);
    track.append(fillBar);
    const value = row[metric];
    const numText = total ? `${number(value)} · ${percent(value / total)}` : number(value);
    line.append(name, track, el("div", "num", numText));
    list.append(line);
  }
  return list;
}

function setWindow(days) {
  const value = String(days);
  const select = document.getElementById("days");
  const custom = document.getElementById("customDays");
  const preset = PRESET_DAYS.includes(value);
  select.value = preset ? value : "custom";
  custom.hidden = preset;
  custom.value = value;
}

function selectedDays() {
  const select = document.getElementById("days");
  const days = select.value === "custom" ? document.getElementById("customDays").value : select.value;
  const parsed = Number(days);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 365) {
    throw new Error("Enter a window from 1 to 365 days");
  }
  return parsed;
}

function renderMeta() {
  const generated = new Date(report.generatedAt);
  document.getElementById("meta").textContent =
    `${report.window.from} to ${report.window.to} (${report.window.days} days) · generated ${generated.toLocaleString()}`;
  setWindow(report.window.days);
}

function renderKpis() {
  const o = report.overview;
  const users = report.users;
  const growth = users ? `vs ${number(users.newInPreviousWindow)} in previous ${report.window.days} days` : "";
  fill(
    "kpis",
    ...(users
      ? [
          kpi("Registered users", number(users.total), `${number(users.active)} active · ${number(users.inactive)} deactivated`),
          kpi("New signups", number(users.newInWindow), growth),
        ]
      : []),
    kpi("Total installs", number(o.totalInstalls), `${number(o.newInstalls)} new in window`),
    kpi("Active installs", number(o.activeInstalls), "in this window"),
    kpi("Active today", number(o.latestDau), `${o.averageDau.toFixed(1)} avg per day`),
    kpi("Weekly active", number(o.wau), "last 7 days"),
    kpi("Monthly active", number(o.mau), `stickiness ${percent(o.stickiness)}`),
    kpi("Sessions", number(o.sessions), `median ${seconds(report.sessions.durationSeconds?.median)}`),
    kpi("Onboarding completion", percent(report.onboarding.completionRate), `of ${report.onboarding.started} who started`),
    kpi("AI success", percent(report.ai.successRate), `median ${millis(report.ai.latencyMs?.median)}`),
  );
}

function barChart(points, metric) {
  const width = 900;
  const height = 220;
  const pad = { top: 14, right: 10, bottom: 26, left: 34 };
  const max = Math.max(...points.map((point) => point[metric]), 1);
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const step = plotWidth / points.length;
  const chart = svg("svg", { viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: "none", role: "img" });

  for (const fraction of [0, 0.5, 1]) {
    const y = pad.top + plotHeight * (1 - fraction);
    chart.append(svg("line", { x1: pad.left, x2: width - pad.right, y1: y, y2: y, class: "grid" }));
    const tick = svg("text", { x: pad.left - 6, y: y + 3, "text-anchor": "end" });
    tick.textContent = String(Math.round(max * fraction));
    chart.append(tick);
  }

  const labelEvery = Math.ceil(points.length / 10);
  points.forEach((point, index) => {
    const value = point[metric];
    const barHeight = (value / max) * plotHeight;
    const x = pad.left + index * step + step * 0.15;
    const bar = svg("rect", {
      x,
      y: pad.top + plotHeight - barHeight,
      width: Math.max(step * 0.7, 1),
      height: barHeight,
      rx: 2,
      class: "bar",
    });
    const tip = svg("title", {});
    tip.textContent = `${point.day}: ${value}`;
    bar.append(tip);
    chart.append(bar);
    if (index % labelEvery === 0) {
      const day = svg("text", { x: x + step * 0.35, y: height - 8, "text-anchor": "middle" });
      day.textContent = point.day.slice(5);
      chart.append(day);
    }
  });
  return chart;
}

function renderDaily() {
  fill("dailyChart", barChart(report.daily, document.getElementById("dailyMetric").value));
}

function renderUsers() {
  const users = report.users;
  if (!users) return fill("users", empty("This report predates user metrics. Select Refresh data."));
  const chart = el("div", "chart");
  chart.append(barChart(users.daily, document.getElementById("userMetric").value));
  const toDeactivate = users.daysToDeactivation;
  fill(
    "users",
    stats(
      stat("Total", number(users.total)),
      stat("Active", number(users.active)),
      stat("Deactivated", number(users.inactive)),
      stat("Signups in window", number(users.newInWindow)),
      stat("Previous window", number(users.newInPreviousWindow)),
      stat("Deactivated in window", number(users.deactivatedInWindow)),
      stat("Median days to deactivate", toDeactivate ? number(toDeactivate.median) : "–"),
    ),
    chart,
    subhead("Signups by weekday"),
    bars(users.signupWeekday, { total: users.newInWindow }),
  );
}

function renderUserList() {
  const list = report.users?.list;
  const count = document.getElementById("userCount");
  if (!list) {
    count.textContent = "";
    return fill("userList", empty("This report predates the user list. Select Refresh data."));
  }
  const search = document.getElementById("userSearch").value.trim().toLocaleLowerCase();
  const status = document.getElementById("userStatus").value;
  const rows = list.filter(
    (user) =>
      (status === "all" || user.status === status) &&
      (!search || user.displayName.toLocaleLowerCase().includes(search)),
  );
  count.textContent = `Showing ${rows.length} of ${list.length} users, newest first. Times are in your local time zone.`;
  if (rows.length === 0) return fill("userList", empty("No users match"));

  const table = el("table");
  const head = el("tr");
  head.append(
    el("th", "", "#"),
    el("th", "left", "Display name"),
    el("th", "left", "Account created"),
    el("th", "left", "Status"),
    el("th", "left", "Deactivated"),
  );
  table.append(head);
  rows.forEach((user, index) => {
    const row = el("tr");
    const badge = el("span", `badge ${user.status}`, user.status === "inactive" ? "Deactivated" : "Active");
    const statusCell = el("td", "left");
    statusCell.append(badge);
    row.append(
      el("td", "", index + 1),
      el("td", "left", user.displayName || "(no name)"),
      el("td", "left", formatDate(user.createdAt)),
      statusCell,
      el("td", "left", user.deactivatedAt ? formatDate(user.deactivatedAt) : ""),
    );
    table.append(row);
  });
  fill("userList", table);
}

function renderRegions() {
  const regions = report.installsByRegion;
  if (!regions) return fill("regions", empty("This report predates region data. Select Refresh data."));
  if (regions.length === 0) return fill("regions", empty("No installs yet"));
  const total = regions.reduce((sum, region) => sum + region.installs, 0);
  const max = Math.max(...regions.map((region) => region.installs));
  const table = el("table");
  const head = el("tr");
  head.append(
    el("th", "left", "Country/region"),
    el("th", "left", "Share of installs"),
    el("th", "", "All installs"),
    el("th", "", `New in ${report.window.days} days`),
    el("th", "", `Active in ${report.window.days} days`),
  );
  table.append(head);
  for (const region of regions) {
    const row = el("tr");
    const name = el("td", "left", `${flag(region.region)} ${regionName(region.region)}`.trim());
    name.title = region.region;
    const shareCell = el("td", "left");
    const bar = el("span", "share");
    const fillBar = el("span");
    fillBar.style.setProperty("width", `${(region.installs / max) * 100}%`);
    bar.append(fillBar);
    shareCell.append(bar, document.createTextNode(percent(region.installs / total)));
    row.append(
      name,
      shareCell,
      el("td", "", number(region.installs)),
      el("td", "", number(region.newInWindow)),
      el("td", "", number(region.activeInWindow)),
    );
    table.append(row);
  }
  fill("regions", table);
}

function renderRetention() {
  const { days, cohorts } = report.retention;
  if (cohorts.length === 0) return fill("retention", empty());
  const table = el("table");
  const head = el("tr");
  head.append(el("th", "", "Week of"), el("th", "", "Installs"), ...days.map((day) => el("th", "", `Day ${day}+`)));
  table.append(head);
  for (const cohort of cohorts) {
    const row = el("tr");
    row.append(el("td", "", cohort.cohort), el("td", "", cohort.installs));
    for (const point of cohort.points) {
      const cell = el("td", "", point.rate === null ? "" : percent(point.rate));
      if (point.rate !== null) {
        cell.title = `${point.retained} of ${point.eligible} eligible installs`;
        cell.style.setProperty("background", `color-mix(in srgb, var(--accent) ${Math.round(point.rate * 70)}%, transparent)`);
      }
      row.append(cell);
    }
    table.append(row);
  }
  fill("retention", table);
}

function renderFunnel() {
  const total = report.funnel[0]?.installs ?? 0;
  if (!total) return fill("funnel", empty("No new installs in this window"));
  fill(
    "funnel",
    bars(
      report.funnel.map((step) => ({ value: step.label, count: step.installs, installs: step.installs })),
      { total, limit: 20 },
    ),
  );
}

function renderOnboarding() {
  const o = report.onboarding;
  fill(
    "onboarding",
    stats(stat("Started", number(o.started)), stat("Completed", number(o.completed)), stat("Completion", percent(o.completionRate))),
    subhead("Validation errors by step"),
    bars(o.stepErrors),
  );
}

function renderAi() {
  const ai = report.ai;
  fill(
    "ai",
    stats(
      stat("Requests", number(ai.requests)),
      stat("Success rate", percent(ai.successRate)),
      stat("Median latency", millis(ai.latencyMs?.median)),
      stat("90th percentile", millis(ai.latencyMs?.p90)),
    ),
    subhead("Outcomes"),
    bars(ai.outcomes),
    subhead("Triggered by"),
    bars(ai.byTrigger),
    subhead("Task"),
    bars(ai.byTask),
  );
}

function renderInsights() {
  const d = report.dailyInsights;
  fill(
    "insights",
    stats(
      stat("Views", number(d.views)),
      stat("Ready when opened", percent(d.readyRate)),
      stat("Refresh limit hit", number(d.refreshCapped)),
    ),
    subhead("Opened from"),
    bars(d.bySource),
  );
}

function renderRecords() {
  const r = report.records;
  const saved = r.saved.reduce((sum, row) => sum + row.count, 0);
  const failed = r.failed.reduce((sum, row) => sum + row.count, 0);
  fill(
    "records",
    stats(stat("Saved", number(saved)), stat("Failed saves", number(failed)), stat("Deleted", number(r.deleted.reduce((sum, row) => sum + row.count, 0)))),
    subhead("Saved by type"),
    bars(r.saved),
    subhead("Logged for"),
    bars(r.dayOffset),
    subhead("Failed saves by type"),
    bars(r.failed),
  );
}

function renderSessions() {
  const s = report.sessions;
  fill(
    "sessions",
    stats(
      stat("Started", number(s.started)),
      stat("Median length", seconds(s.durationSeconds?.median)),
      stat("90th percentile", seconds(s.durationSeconds?.p90)),
      stat("Median screens", number(s.screenViews?.median)),
      stat("Per active day", s.perActiveDay === null ? "–" : s.perActiveDay.toFixed(1)),
    ),
  );
}

function grouped(id, groups) {
  const nodes = groups.map(({ title, counts }) => {
    const group = el("div");
    group.append(el("h3", "", label(title)), bars(counts, { metric: "installs", total: report.overview.activeInstalls, limit: 8 }));
    return group;
  });
  fill(id, ...(nodes.length ? nodes : [empty()]));
}

function renderExplorer() {
  const picker = document.getElementById("eventPicker");
  const selected = picker.value;
  picker.replaceChildren(
    ...report.eventProperties.map((entry) => {
      const option = el("option", "", `${label(entry.event)} (${entry.count})`);
      option.value = entry.event;
      return option;
    }),
  );
  if (selected && report.eventProperties.some((entry) => entry.event === selected)) picker.value = selected;
  const entry = report.eventProperties.find((item) => item.event === picker.value);
  if (!entry || entry.properties.length === 0) return fill("explorer", empty("This event has no properties"));
  fill(
    "explorer",
    ...entry.properties.map((property) => {
      const group = el("div");
      group.append(el("h3", "", label(property.key)));
      if (property.kind === "numeric") {
        const s = property.summary;
        group.append(stats(stat("Median", number(s.median)), stat("90th percentile", number(s.p90)), stat("Mean", number(s.mean))));
      } else {
        group.append(bars(property.values, { limit: 10 }));
      }
      return group;
    }),
  );
}

function render() {
  renderMeta();
  renderKpis();
  renderUsers();
  renderUserList();
  renderRegions();
  renderDaily();
  renderRetention();
  renderFunnel();
  renderOnboarding();
  renderAi();
  renderInsights();
  renderRecords();
  renderSessions();
  fill("screens", bars(report.screens, { limit: 15 }));
  fill("events", bars(report.events, { limit: 25 }));
  grouped("userState", report.userState.map((item) => ({ title: item.key, counts: item.values })));
  grouped(
    "audience",
    Object.entries(report.breakdowns).map(([title, counts]) => ({
      title,
      counts: title === "region" ? counts.map((count) => ({ ...count, value: regionName(count.value) })) : counts,
    })),
  );
  renderExplorer();
  document.getElementById("dashboard").hidden = false;
}

function setStatus(message) {
  const status = document.getElementById("status");
  status.hidden = !message;
  status.textContent = message ?? "";
}

async function load() {
  const config = await fetch("/api/config");
  if (config.ok) defaultDays = (await config.json()).defaultDays;
  setWindow(defaultDays);
  const response = await fetch("/api/report");
  if (response.status === 404) {
    setStatus("No report yet. Choose a window and select Refresh data.");
    document.getElementById("meta").textContent = "No report generated";
    return;
  }
  if (!response.ok) throw new Error((await response.json()).error);
  report = await response.json();
  setStatus();
  render();
}

async function refresh() {
  const button = document.getElementById("refresh");
  let days;
  try {
    days = selectedDays();
  } catch (error) {
    return setStatus(error.message);
  }
  button.disabled = true;
  setStatus(`Reading ${days} days of telemetry and users from Azure…`);
  try {
    const response = await fetch(`/api/refresh?days=${days}`, {
      method: "POST",
      headers: { "X-Cecy-Dashboard": "1" },
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error);
    report = body;
    setStatus();
    render();
  } catch (error) {
    setStatus(`Refresh failed: ${error.message}`);
  } finally {
    button.disabled = false;
  }
}

document.getElementById("refresh").addEventListener("click", refresh);
document.getElementById("days").addEventListener("change", (event) => {
  const custom = document.getElementById("customDays");
  custom.hidden = event.target.value !== "custom";
  if (!custom.hidden) custom.focus();
});
document.getElementById("customDays").addEventListener("keydown", (event) => event.key === "Enter" && refresh());
document.getElementById("userMetric").addEventListener("change", () => report && renderUsers());
document.getElementById("userSearch").addEventListener("input", () => report && renderUserList());
document.getElementById("userStatus").addEventListener("change", () => report && renderUserList());
document.getElementById("dailyMetric").addEventListener("change", () => report && renderDaily());
document.getElementById("eventPicker").addEventListener("change", () => report && renderExplorer());
load().catch((error) => setStatus(`Could not load report: ${error.message}`));
