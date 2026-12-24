import { h } from "./dom.js";
import {
  averageTurn, filterRounds, firstPercent, format, matches, percent, statGroups, toCsv, toMapCsv, toStatsCsv,
} from "./history-data.js";
import { SERIES, mapName } from "./lobby.js";
import { tab } from "./storage.js";

const app = document.getElementById("app");
let key = tab.get("history-key") ?? "";
let rounds = [];
let search = "";
let view = "rounds";
let sort = { by: "overall", down: true };
const filters = { players: 0, days: 0, solo: false };

async function call(path, options = {}) {
  const res = await fetch("api/rounds" + path, { ...options, headers: { authorization: "Bearer " + encodeURIComponent(key) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? "The history could not be loaded."), { status: res.status });
  return body;
}

async function load() {
  app.replaceChildren(h("main", { class: "home" }, h("div", { class: "home-card" }, h("h1", {}, "Loading"))));
  const all = [];
  let next = "";
  do {
    const page = await call(next && "?before=" + next);
    all.push(...page.rounds);
    next = page.next;
  } while (next);
  rounds = all;
}

function login(message) {
  const input = h("input", { id: "key", type: "password", autocomplete: "current-password" });
  const open = async () => {
    key = input.value;
    try {
      await load();
      tab.set("history-key", key);
      page();
    } catch (error) {
      tab.remove("history-key");
      login(error.message);
    }
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && open());
  app.replaceChildren(
    h("main", { class: "home" },
      h("div", { class: "home-card" },
        h("h1", {}, "Ban history"),
        message && h("p", { class: "notice", role: "alert" }, message),
        h("label", { for: "key" }, "Password"),
        input,
        h("button", { class: "btn gold", onclick: open }, "Open"),
      )),
  );
  input.focus();
}

function row(r) {
  const team = (t) => r.players.filter((p) => p.team === t).map((p) => p.name).join(", ") || "Empty";
  const minutes = Math.max(1, Math.round((r.finishedAt - r.startedAt) / 60000));
  const remove = async () => {
    if (!confirm("Delete this round from the history? This cannot be undone.")) return;
    try {
      await call("/" + r.id, { method: "DELETE" });
      rounds = rounds.filter((x) => x !== r);
      list();
    } catch (error) {
      alert(error.message);
    }
  };
  return h("article", { class: "panel round" },
    h("div", { class: "round-head" },
      h("strong", {}, new Date(r.finishedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })),
      h("span", { class: "tag" }, format(r)),
      h("span", { class: "dim" }, `took ${minutes} min`),
      h("button", { class: "tool red", onclick: remove }, "Delete")),
    h("p", {}, h("span", { class: "dim" }, "Players: "), `${team(0)} vs ${team(1)}`, h("span", { class: "dim" }, ` (${team(r.firstTeam)} won the flip)`)),
    h("p", {}, h("span", { class: "dim" }, "Observers: "), r.observers.join(", ") || "None"),
    h("div", { class: "round-bans" }, r.players.map((p, i) =>
      h("div", { class: "history team" + p.team },
        h("strong", {}, p.name),
        h("ol", {}, r.bans.map((b, n) => ({ ...b, n: n + 1 })).filter((b) => b.player === i)
          .map((b) => h("li", {}, h("span", { class: "num" }, String(b.n)), mapName(b.map))))))),
    h("p", {}, h("span", { class: "dim" }, "Maps left: "), r.mapsLeft.map(mapName).join(", ")),
  );
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const filtered = () => filterRounds(rounds, filters);

function list() {
  const all = filtered();
  const shown = all.filter((r) => matches(r, search));
  const people = new Set(shown.flatMap((r) => [...r.players.map((p) => p.name), ...r.observers]).map((n) => n.toLowerCase()));
  app.querySelector("#summary").textContent = `${plural(shown.length, "round")}, ${plural(people.size, "different name")}`;
  const empty = all.length ? "Nothing matches that search." : rounds.length ? "No rounds match these filters." : "No finished rounds yet.";
  app.querySelector("#content").replaceChildren(...(shown.length ? shown.map(row) : [h("p", { class: "dim" }, empty)]));
}

function statsView() {
  const shown = filtered();
  app.querySelector("#summary").textContent = plural(shown.length, "round");
  if (!shown.length) return app.querySelector("#content").replaceChildren(h("p", { class: "dim" }, "No rounds match these filters."));
  app.querySelector("#content").replaceChildren(
    ...statGroups(shown).map(({ label, stats }) =>
      h("section", { class: "stat-group" }, h("h2", {}, label, h("small", {}, plural(stats.rounds, "round"))), statsTable(label, stats))),
    h("p", { class: "dim" },
      "Ban rate is how often a map was banned out of the rounds that had it in the pool. Shorter series need more bans, so compare a map with the \"All maps together\" row in the same column."),
  );
}

function statsTable(label, stats) {
  const columns = [
    { id: "map", label: "Map", value: (r) => mapName(r.map) },
    { id: "overall", label: "Overall", note: plural(stats.rounds, "round"), value: (r) => percent(r.overall), of: (r) => r.overall },
    ...SERIES.map((n) => ({ id: "bo" + n, label: "BO" + n, note: plural(stats.counts[n], "round"), value: (r) => percent(r.series[n]), of: (r) => r.series[n] })),
    { id: "first", label: "Banned first", note: "% of rounds", value: firstPercent, of: (r) => ({ banned: r.first, pool: r.overall.pool }) },
    { id: "turn", label: "Average ban", note: "1 is earliest", value: averageTurn },
  ];
  const by = columns.find((c) => c.id === sort.by);
  const rows = [...stats.rows].sort((a, b) => {
    const [x, y] = [by.value(a), by.value(b)];
    // Maps with no data for the column stay at the bottom in both directions.
    if (x === null || y === null) return (x === null) - (y === null);
    const order = typeof x === "string" ? x.localeCompare(y) : x - y;
    return (sort.down ? -order : order) || mapName(a.map).localeCompare(mapName(b.map));
  });
  const show = (c, r) => {
    const v = c.value(r);
    if (v === null) return h("td", { class: "dim" }, "-");
    if (!c.of) return h("td", {}, v.toFixed(1));
    const { banned, pool } = c.of(r);
    return h("td", {}, `${Math.round(v)}%`, h("small", {}, `${banned}/${pool}`));
  };
  const line = (r, name) => h("tr", {}, h("th", { scope: "row" }, name), columns.slice(1).map((c) => show(c, r)));
  return h("div", { class: "table-wrap" },
    h("table", { class: "stats", "aria-label": `${label} ban rates` },
      h("thead", {}, h("tr", {}, columns.map((c) =>
        h("th", { scope: "col", "aria-sort": c === by ? (sort.down ? "descending" : "ascending") : "none" },
          h("button", { onclick: () => { sort = { by: c.id, down: c === by ? !sort.down : c.id !== "map" && c.id !== "turn" }; statsView(); } },
            c.label + (c === by ? (sort.down ? " \u25be" : " \u25b4") : "")),
          c.note && h("small", {}, c.note))))),
      h("tbody", {}, rows.map((r) => line(r, mapName(r.map)))),
      h("tfoot", {}, line(stats.average, "All maps together"))));
}

function save(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function page() {
  const inStats = view === "stats";
  const show = inStats ? statsView : list;
  const refresh = () => load().then(page, (error) => login(error.message));
  const tabButton = (id, label) => h("button", { class: view === id ? "on" : "", "aria-pressed": String(view === id), onclick: () => { view = id; page(); } }, label);
  const pick = (label, name, options) =>
    h("select", { "aria-label": label, onchange: (e) => { filters[name] = Number(e.target.value); show(); } },
      options.map(([value, text]) => h("option", { value: String(value), selected: filters[name] === value }, text)));
  const download = (label, name, text) => h("button", { class: "btn small", onclick: () => save(name, text()) }, label);
  app.replaceChildren(
    h("main", { class: "records" },
      h("header", { class: "top" },
        h("div", { class: "brand" }, "Ban history"),
        h("div", { class: "choice-options" }, tabButton("rounds", "Rounds"), tabButton("stats", "Map stats")),
        h("div", { class: "invite" },
          h("button", { class: "btn small", onclick: refresh }, "Refresh"),
          h("button", { class: "btn small", onclick: () => { tab.remove("history-key"); key = ""; rounds = []; login(); } }, "Lock"))),
      h("div", { class: "record-filters" },
        pick("Player count", "players", [[0, "All player counts"], [2, "1v1"], [4, "2v2"], [6, "3v3"]]),
        pick("Dates", "days", [[0, "All time"], [7, "Last 7 days"], [30, "Last 30 days"], [90, "Last 90 days"]]),
        h("label", {}, h("input", { type: "checkbox", checked: filters.solo, onchange: (e) => { filters.solo = e.target.checked; show(); } }), "Include solo tests"),
        !inStats && h("input", { type: "search", placeholder: "Find a name or map", "aria-label": "Find a name or map", value: search, oninput: (e) => { search = e.target.value; list(); } }),
        h("span", { class: "downloads" },
          inStats
            ? [
                download("Download this table", "map-ban-rates.csv", () => toStatsCsv(statGroups(filtered()))),
                download("Download for pivot tables", "map-bans-by-round.csv", () => toMapCsv(filtered())),
              ]
            : download("Download rounds", "ban-history.csv", () => toCsv(filtered().filter((r) => matches(r, search)))))),
      h("p", { id: "summary", role: "status" }),
      h("div", { id: "content" }),
    ),
  );
  show();
}

if (key) load().then(page, (error) => login(error.status === 401 ? null : error.message));
else login();
