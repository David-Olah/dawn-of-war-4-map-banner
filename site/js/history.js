import { h } from "./dom.js";
import { countBans, format, matches, toCsv } from "./history-data.js";
import { mapName } from "./lobby.js";
import { tab } from "./storage.js";

const app = document.getElementById("app");
let key = tab.get("history-key") ?? "";
let rounds = [];
let search = "";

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

function list() {
  const shown = rounds.filter((r) => matches(r, search));
  const people = new Set(shown.flatMap((r) => [...r.players.map((p) => p.name), ...r.observers]).map((n) => n.toLowerCase()));
  app.querySelector("#summary").textContent = `${shown.length} ${shown.length === 1 ? "round" : "rounds"}, ${people.size} different names`;
  app.querySelector("#top").replaceChildren(...countBans(shown).slice(0, 12).map(([map, n]) => h("li", {}, h("span", { class: "num" }, String(n)), mapName(map))));
  app.querySelector("#rounds").replaceChildren(...(shown.length ? shown.map(row) : [h("p", { class: "dim" }, rounds.length ? "Nothing matches that search." : "No finished rounds yet.")]));
}

function page() {
  const download = () => {
    const url = URL.createObjectURL(new Blob([toCsv(rounds.filter((r) => matches(r, search)))], { type: "text/csv" }));
    h("a", { href: url, download: "ban-history.csv" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const refresh = () => load().then(page, (error) => login(error.message));
  app.replaceChildren(
    h("main", { class: "records" },
      h("header", { class: "top" },
        h("div", { class: "brand" }, "Ban history"),
        h("div", { class: "invite" },
          h("input", { type: "search", placeholder: "Find a name or map", "aria-label": "Find a name or map", value: search, oninput: (e) => { search = e.target.value; list(); } }),
          h("button", { class: "btn small", onclick: refresh }, "Refresh"),
          h("button", { class: "btn gold small", onclick: download }, "Download spreadsheet"),
          h("button", { class: "btn small", onclick: () => { tab.remove("history-key"); key = ""; rounds = []; login(); } }, "Lock"))),
      h("p", { id: "summary", role: "status" }),
      h("div", { class: "records-body" },
        h("div", { id: "rounds" }),
        h("aside", { class: "panel" }, h("h2", {}, "Most banned"), h("ol", { class: "ranking", id: "top" }))),
    ),
  );
  list();
}

if (key) load().then(page, (error) => login(error.status === 401 ? null : error.message));
else login();
