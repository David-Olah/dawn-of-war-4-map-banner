import { h, icon } from "./dom.js";
import { MAP_BY_ID } from "./maps.js";
import {
  BIOMES, MATCH_TYPES, PLAYER_COUNTS, SERIES, bansFor, cleanName, currentTurn, defaultFilters, emptySeats,
  isPlaying, mapsLeft, mapName, openSeats, poolFor, startProblem, teamOf,
} from "./lobby.js";
import { connectRelay } from "./relay.js";
import { hostLobby, joinLobby } from "./session.js";
import { formatCode, parseCode } from "./secure.js";
import { saveRound, sendSavedRounds } from "./history-queue.js";
import { dropOldLobbies, forgetLobby, getIdentity, local, savedLobby, saveLobby, tab } from "./storage.js";

const app = document.getElementById("app");
const toastBox = document.getElementById("toast");
const title = document.title;
const TYPE_NAMES = { annihilation: "Annihilation", domination: "Domination", maelstrom: "Maelstrom", defence: "Defence" };
const GOALS = {
  annihilation: "Destroy all enemy headquarters while defending your own.",
  domination: "Capture and hold Strategic Locations to gain Victory Points.",
  maelstrom: "Secure objectives that appear across the map to achieve victory.",
  defence: "Defend your base from waves of enemy attacks.",
};
const FLIP_MS = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1500 : 3600;
const flipWinner = (state) => (state.settings.players > 2 ? teamName(state.firstTeam) : state.order[0].name);
const teamName = (team) => `Team ${"AB"[team]}`;

let session = null;
let selected = null;
let search = "";
let openMenu = null;
let busy = false;
let shownRound = null;
let flipUntil = 0;
let lastDrawn = "";

let toastTimer;
function toast(text) {
  toastBox.textContent = text;
  toastBox.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastBox.classList.remove("show"), 4000);
}

async function act(action) {
  if (busy) return;
  busy = true;
  draw(true);
  const error = await session.act(action);
  busy = false;
  if (error) toast(error);
  draw(true);
}



function home(message) {
  session = null;
  document.title = title;
  const invited = parseCode(location.hash);
  const name = h("input", { id: "name", maxlength: "24", autocomplete: "nickname", value: local.get("name") ?? "", placeholder: "Your name" });
  const code = h("input", { id: "code", autocomplete: "off", spellcheck: "false", placeholder: "ABCDE-FGHJK", "aria-label": "Invite code" });
  const named = (go) => {
    if (!name.value.trim()) {
      name.focus();
      return toast("Enter a name first.");
    }
    local.set("name", cleanName(name.value));
    go();
  };
  const joinTyped = () => {
    const parsed = parseCode(code.value);
    if (!parsed) return toast("That invite code is not complete. It has 10 letters and numbers.");
    named(() => enter(parsed));
  };
  const onEnter = (go) => (e) => e.key === "Enter" && go();
  const join = () => named(() => enter(invited));
  const create = () => named(() => enter(null));
  name.addEventListener("keydown", onEnter(invited ? join : create));
  code.addEventListener("keydown", onEnter(joinTyped));

  app.replaceChildren(
    h("main", { class: "home" },
      h("div", { class: "home-card" },
        h("h1", {}, "Dawn of War 4", h("span", {}, "Map bans")),
        message && h("p", { class: "notice" }, message),
        h("label", { for: "name" }, "Name"),
        name,
        invited
          ? [
              h("button", { class: "btn gold", onclick: join }, "Join lobby"),
              h("p", { class: "dim" }, `Invite code ${formatCode(invited)}. You join as an observer and can then take an empty player slot.`),
              h("button", { class: "link", onclick: () => { history.replaceState(null, "", location.pathname); home(); } }, "Create my own lobby instead"),
            ]
          : [
              h("button", { class: "btn gold", onclick: create }, "Create lobby"),
              h("div", { class: "or" }, "or join one"),
              h("div", { class: "row" }, code, h("button", { class: "btn", onclick: joinTyped }, "Join")),
            ],
      ),
    ),
  );
  name.focus();
}

const waitingPage = (text, detail) =>
  h("main", { class: "home" },
    h("div", { class: "home-card" }, h("h1", {}, text), detail && h("p", { class: "dim" }, detail), h("button", { class: "btn", onclick: leave }, "Back")),
  );

async function enter(code) {
  app.replaceChildren(waitingPage("Connecting"));
  selected = null;
  shownRound = null;
  lastDrawn = "";
  const saved = code && savedLobby(code);
  const name = local.get("name") ?? "Player";
  try {
    const identity = await getIdentity(saved?.slot);
    const common = { identity, name, connect: connectRelay, onChange: draw };
    const isMine = saved && saved.state.hostId === identity.id;
    if (!code || isMine) {
      session = await hostLobby({ ...common, onFinished: saveRound, saved: isMine ? saved : null, save: (r) => saveLobby({ ...r, slot: identity.slot }) });
    } else {
      session = await joinLobby({ ...common, code });
    }
  } catch (error) {
    console.error(error);
    return home("This browser could not open a lobby. Use a current browser and an https link.");
  }
  tab.set("active", session.code);
  history.replaceState(null, "", "#" + formatCode(session.code));
  draw(true);
}

async function leave() {
  if (session?.isHost) {
    if (!confirm("Close this lobby for everyone?")) return;
    forgetLobby(session.code);
  }
  tab.remove("active");
  history.replaceState(null, "", location.pathname);
  const old = session;
  home();
  await old?.close();
}



function draw(force) {
  if (!session) return;
  const view = session.view();
  if (view.removed) {
    lastDrawn = "";
    return app.replaceChildren(waitingPage("You were removed", "The host removed you from this lobby. If they let you back in, this page rejoins by itself."));
  }
  const state = view.state;
  if (!state || !state.members[session.me]) {
    lastDrawn = "";
    const text = view.connected ? "Looking for the host" : "Connecting";
    if (app.querySelector("h1")?.textContent !== text) {
      app.replaceChildren(waitingPage(text, "The lobby opens as soon as the host's page answers. The host needs to have it open."));
    }
    return;
  }

  if (shownRound === null) shownRound = state.round;
  else if (state.round !== shownRound) {
    shownRound = state.round;
    openMenu = null;
    if (state.phase === "banning") {
      flipUntil = Date.now() + FLIP_MS;
      setTimeout(() => draw(true), FLIP_MS + 20);
    }
  }
  const flipping = state.phase === "banning" && Date.now() < flipUntil;

  // Beats arrive every few seconds. Redrawing only on real changes keeps focus and scroll position.
  const key = JSON.stringify([state, view.online, view.connected, view.hostOnline, flipping]);
  if (force !== true && key === lastDrawn) return;
  lastDrawn = key;

  const pool = state.phase === "lobby" ? poolFor(state.settings.filters) : state.pool;
  if (!pool.includes(selected)) selected = pool[0] ?? null;
  const turn = currentTurn(state);
  const myTurn = turn?.id === session.me && !flipping;
  document.title = myTurn ? "Your turn to ban" : title;

  const focusId = document.activeElement?.dataset?.key;
  const caret = document.activeElement?.selectionStart;
  const scroll = app.querySelector(".grid")?.scrollTop ?? 0;
  const sideScroll = app.querySelector(".side")?.scrollTop ?? 0;

  app.replaceChildren(
    h("div", { class: "lobby" },
      header(view),
      h("aside", { class: "side" }, state.phase === "lobby" ? lobbySide(state, view) : banSide(state, view)),
      h("main", { class: "browser" },
        state.phase === "lobby" ? filterBar(state) : banBar(state, view, flipping),
        grid(state, pool),
      ),
      detail(state, myTurn),
    ),
    flipping ? flipOverlay(state) : "",
  );

  fitGrid();
  app.querySelector(".grid").scrollTop = scroll;
  app.querySelector(".side").scrollTop = sideScroll;
  if (focusId) {
    const el = app.querySelector(`[data-key="${CSS.escape(focusId)}"]`);
    el?.focus({ preventScroll: true });
    if (typeof caret === "number" && el?.setSelectionRange) el.setSelectionRange(caret, caret);
  }
}

function header(view) {
  const code = formatCode(session.code);
  const copy = async (text, done) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(done);
    } catch {
      prompt("Copy this:", text);
    }
  };
  const problem = !view.connected ? "Reconnecting" : !view.hostOnline ? "The host is offline. Waiting for them to come back" : null;
  return h("header", { class: "top" },
    h("div", { class: "brand" }, "Dawn of War 4 ", h("span", {}, "Map bans")),
    problem && h("div", { class: "problem", role: "status" }, problem),
    h("div", { class: "invite" },
      h("span", { class: "dim" }, "Invite code"),
      h("button", { class: "code", title: "Copy the code", "data-key": "code", onclick: () => copy(code, "Code copied") }, code),
      h("button", { class: "btn gold small", "data-key": "copylink", onclick: () => copy(location.href, "Invite link copied") }, "Copy invite link"),
      h("button", { class: "btn small", "data-key": "leave", onclick: leave }, session.isHost ? "Close lobby" : "Leave"),
    ),
  );
}

const dot = (view, id) =>
  h("span", { class: "dot" + (view.online.includes(id) ? " on" : ""), title: view.online.includes(id) ? "Connected" : "Disconnected" });

function person(state, view, id, ...buttons) {
  return h("div", { class: "person" },
    dot(view, id),
    h("span", { class: "who" }, state.members[id].name),
    id === state.hostId && h("span", { class: "tag" }, "Host"),
    id === session.me && h("span", { class: "tag me" }, "You"),
    h("span", { class: "tools" }, buttons),
  );
}

const tool = (label, key, onclick, props = {}) => h("button", { class: "tool", "data-key": key, disabled: busy, onclick, ...props }, label);

function choice(label, options, value, name) {
  return h("div", { class: "choice", role: "group", "aria-label": label },
    h("span", { class: "choice-label" }, label),
    h("div", { class: "choice-options" },
      options.map(([v, text]) =>
        h("button", {
          class: v === value ? "on" : "",
          "aria-pressed": String(v === value),
          "data-key": `${name}-${v}`,
          disabled: !session.isHost || busy,
          onclick: () => v !== value && act({ type: "settings", patch: { [name]: v } }),
        }, text),
      ),
    ),
  );
}

function lobbySide(state, view) {
  const { settings } = state;
  const host = session.isHost;
  const seats = openSeats(settings);
  const observers = Object.keys(state.members).filter((id) => !state.seats.includes(id));
  const firstFree = (team) => seats.find((s) => !state.seats[s] && (team === undefined || teamOf(s) === team));
  const kick = (id) => tool("Kick", "kick-" + id, () => confirm(`Remove ${state.members[id].name} from the lobby?`) && act({ type: "kick", id }), { class: "tool red" });

  const seatRow = (seat) => {
    const id = state.seats[seat];
    const mine = id === session.me;
    return h("div", { class: "seat team" + teamOf(seat) },
      settings.players === 2 && h("div", { class: "seat-name" }, `Player ${teamOf(seat) + 1}`),
      id
        ? person(state, view, id,
            mine && tool("Observe", "stand", () => act({ type: "stand" })),
            host && !mine && tool("To observers", "out-" + id, () => act({ type: "move", id, seat: null })),
            host && !mine && kick(id),
          )
        : h("button", { class: "take", "data-key": "seat-" + seat, disabled: busy, onclick: () => act({ type: "sit", seat }) },
            state.seats.includes(session.me) ? "Empty, move here" : "Empty, click to play"),
    );
  };
  const moveIn = (id) =>
    settings.players === 2
      ? [tool("To player", "in-" + id, () => act({ type: "move", id, seat: firstFree() }), { disabled: busy || firstFree() === undefined })]
      : [0, 1].map((t) => tool("To " + "AB"[t], `in${t}-${id}`, () => act({ type: "move", id, seat: firstFree(t) }), {
          disabled: busy || firstFree(t) === undefined, title: "Move to " + teamName(t),
        }));

  const size = poolFor(settings.filters).length;
  const bans = bansFor(settings, size);
  const problem = startProblem(state);
  const empty = emptySeats(state);
  const emptyText = empty === 1 ? "1 player slot is empty." : `${empty} player slots are empty.`;
  const begin = () => (!empty || confirm(`${emptyText} Start anyway?`)) && act({ type: "start" });
  const removed = Object.entries(state.removed);

  return [
    h("section", { class: "panel" },
      h("h2", {}, "Match", !host && h("span", { class: "dim" }, " set by the host")),
      choice("Players", PLAYER_COUNTS.map((n) => [n, `${n / 2}v${n / 2}`]), settings.players, "players"),
      choice("Series", SERIES.map((n) => [n, `BO${n}`]), settings.bestOf, "bestOf"),
    ),
    h("section", { class: "panel" }, h("h2", {}, "Players"),
      settings.players === 2
        ? seats.map(seatRow)
        : [0, 1].map((t) => h("div", { class: "team-group" }, h("div", { class: "seat-name" }, teamName(t)), seats.filter((s) => teamOf(s) === t).map(seatRow)))),
    h("section", { class: "panel grow" },
      h("h2", {}, `Observers (${observers.length})`),
      observers.length
        ? observers.map((id) => person(state, view, id, host && moveIn(id), host && id !== session.me && kick(id)))
        : h("p", { class: "dim" }, "Anyone who opens the invite link shows up here."),
      host && removed.length > 0 && [
        h("h2", { class: "gap" }, "Removed"),
        removed.map(([id, name]) => h("div", { class: "person" }, h("span", { class: "who" }, name),
          h("span", { class: "tools" }, tool("Allow back", "allow-" + id, () => act({ type: "allow", id }))))),
      ],
    ),
    h("section", { class: "panel start" },
      h("p", { class: "dim" }, problem ?? `${bans} ${bans === 1 ? "ban" : "bans"} from a pool of ${size}. ${empty ? emptyText : "A coin flip decides who bans first."}`),
      host
        ? h("button", { class: "btn gold big", "data-key": "start", disabled: Boolean(problem) || busy, onclick: begin }, "Start bans")
        : h("p", { class: "wait" }, "Waiting for the host to start"),
    ),
  ];
}

function banSide(state, view) {
  const turn = currentTurn(state);
  // On uneven teams a player can appear in the turn order more than once.
  const players = [...new Map(state.order.map((p) => [p.id, p])).values()];
  const teams = [state.firstTeam, 1 - state.firstTeam].filter((team) => players.some((p) => p.team === team));
  const observers = Object.keys(state.members).filter((id) => !isPlaying(state, id));
  return [
    teams.map((team, i) =>
      h("section", { class: "panel" },
        state.settings.players > 2 && h("h2", {}, teamName(team), i === 0 && h("span", { class: "dim" }, " won the flip")),
        players.filter((p) => p.team === team).map((p) => {
          const bans = state.bans.map((b, n) => ({ ...b, n: n + 1 })).filter((b) => b.by === p.id);
          return h("div", { class: `history team${team}` + (turn?.id === p.id ? " active" : "") },
            h("div", { class: "person" }, dot(view, p.id), h("span", { class: "who" }, p.name),
              i === 0 && state.settings.players === 2 && h("span", { class: "tag" }, "Won flip"),
              p.id === session.me && h("span", { class: "tag me" }, "You"),
              h("span", { class: "count" }, String(bans.length))),
            bans.length
              ? h("ol", {}, bans.map((b) => h("li", {}, h("span", { class: "num" }, String(b.n)), mapName(b.map))))
              : h("p", { class: "dim" }, "No bans yet"),
          );
        }),
      ),
    ),
    h("section", { class: "panel grow" },
      h("h2", {}, `Observers (${observers.length})`),
      observers.map((id) => person(state, view, id,
        session.isHost && id !== session.me && tool("Kick", "kick-" + id, () => confirm(`Remove ${state.members[id].name} from the lobby?`) && act({ type: "kick", id }), { class: "tool red" }))),
    ),
    session.isHost && h("section", { class: "panel start" },
      h("button", {
        class: "btn", "data-key": "reset", disabled: busy,
        onclick: () => (state.phase === "done" || confirm("Cancel these bans and go back to the lobby?")) && act({ type: "reset" }),
      }, state.phase === "done" ? "New round" : "Cancel and go back"),
    ),
  ];
}

function filterBar(state) {
  const { filters, players } = state.settings;
  const host = session.isHost;
  const menu = (key, label, options) => {
    const chosen = filters[key];
    const open = openMenu === key;
    const toggle = (value) => {
      const next = chosen.includes(value) ? chosen.filter((v) => v !== value) : [...chosen, value];
      act({ type: "settings", patch: { filters: { ...filters, [key]: next.length === options.length ? [] : next } } });
    };
    return h("div", { class: "menu" },
      h("button", {
        class: "menu-button" + (chosen.length ? " active" : ""), "aria-expanded": String(open), "data-key": "menu-" + key, disabled: !host,
        title: host ? null : "The host picks the map pool",
        onclick: () => { openMenu = open ? null : key; draw(true); },
      }, h("span", {}, `${label} (${chosen.length ? `${chosen.length}/${options.length}` : "All"})`), icon("chevron", "icon chevron")),
      open && h("div", { class: "menu-list" }, options.map(([value, text, glyph]) =>
        h("button", { class: chosen.includes(value) ? "on" : "", role: "checkbox", "aria-checked": String(chosen.includes(value)), "data-key": `opt-${key}-${value}`, onclick: () => toggle(value) },
          glyph && icon(glyph), h("span", {}, text), h("span", { class: "box" }, chosen.includes(value) && icon("check"))))),
    );
  };
  return h("div", { class: "filters" },
    h("div", { class: "search" }, icon("search"),
      h("input", { type: "search", placeholder: "Map name", "aria-label": "Find a map by name", "data-key": "search", value: search, oninput: (e) => { search = e.target.value; markSearch(); } })),
    menu("types", "Match Types", MATCH_TYPES.map((t) => [t, TYPE_NAMES[t], t])),
    menu("biomes", "Biomes", BIOMES.map((b) => [b, b])),
    menu("players", "Players", PLAYER_COUNTS.map((n) => [n, `${n} Players`])),
    h("button", { class: "btn reset", "data-key": "reset-filters", disabled: !host || busy, onclick: () => { search = ""; openMenu = null; act({ type: "settings", patch: { filters: defaultFilters(players) } }); } }, "Reset"),
  );
}

function markSearch() {
  const text = search.trim().toLowerCase();
  for (const tile of app.querySelectorAll(".tile")) tile.classList.toggle("faded", !mapName(tile.dataset.map).toLowerCase().includes(text));
}

function banBar(state, view, flipping) {
  if (state.phase === "done") {
    const left = mapsLeft(state);
    return h("div", { class: "turn done", role: "status" },
      h("strong", {}, left.length === 1 ? "Map to play" : "Maps to play"),
      h("span", {}, left.map(mapName).join(", ")));
  }
  const turn = currentTurn(state);
  const mine = turn.id === session.me;
  const away = !view.online.includes(turn.id);
  const text = flipping ? "Flipping the coin" : mine ? "Your turn to ban" : `${turn.name} is banning`;
  return h("div", { class: "turn" + (mine && !flipping ? " mine" : ""), role: "status" },
    h("strong", {}, text),
    h("span", {}, away && !flipping ? "Disconnected, waiting for them to come back" : `Ban ${state.bans.length + 1} of ${state.bansNeeded}`),
    !flipping && h("span", { class: "flip-result" }, `${flipWinner(state)} won the coin flip`));
}

function grid(state, pool) {
  const bans = new Map(state.bans.map((b, i) => [b.map, { ...b, n: i + 1 }]));
  if (!pool.length) return h("div", { class: "grid empty" }, h("p", {}, "No maps match these filters."));
  const text = state.phase === "lobby" ? search.trim().toLowerCase() : "";
  return h("div", { class: "grid" + (state.phase === "done" ? " finished" : "") },
    pool.map((id) => {
      const map = MAP_BY_ID.get(id);
      const ban = bans.get(id);
      const by = ban && state.order.find((p) => p.id === ban.by)?.name;
      return h("button", {
        class: "tile" + (id === selected ? " selected" : "") + (ban ? " banned" : "") + (map.name.toLowerCase().includes(text) ? "" : " faded"),
        "data-map": id, "data-key": "map-" + id, "aria-pressed": String(id === selected),
        "aria-label": ban ? `${map.name}, banned by ${by}` : map.name,
        onclick: () => { selected = id; draw(true); },
      },
        h("img", { src: `img/tiles/${id}.webp`, alt: "", draggable: "false" }),
        h("span", { class: "tile-type", title: TYPE_NAMES[map.type] }, icon(map.type)),
        h("span", { class: "tile-players" }, String(map.players), icon("people")),
        ban && icon("cross", "x"),
        ban && h("span", { class: "tile-by" }, by),
        h("span", { class: "tile-name" }, map.name),
      );
    }),
  );
}

function detail(state, myTurn) {
  const map = MAP_BY_ID.get(selected);
  if (!map) return h("aside", { class: "detail" });
  const banned = state.bans.some((b) => b.map === selected);
  const [w, height] = map.size;
  const at = ([x, y]) => ({ left: x * 100 + "%", top: y * 100 + "%" });
  const label = banned ? "Banned" : busy ? "Banning" : state.phase === "banning" && !myTurn ? "Not your turn" : "Ban map";
  return h("aside", { class: "detail" },
    h("div", { class: "layout-frame" },
      h("div", { class: "layout" + (banned ? " banned" : ""), style: { "aspect-ratio": `${w} / ${height}`, "--ratio": String(w / height) } },
        h("img", { src: `img/layouts/${selected}.webp`, alt: `Layout of ${map.name}` }),
        map.requisition.map((p) => h("i", { class: "pt req", style: at(p) })),
        map.power.map((p) => h("i", { class: "pt pow", style: at(p) })),
        map.starts.map((p, i) => h("b", { class: "pt start" + i, style: at(p) }, "ABCDEF"[i])),
      ),
    ),
    h("div", { class: "info" },
      h("h2", {}, icon(map.type), map.name),
      h("p", { class: "facts" }, `${TYPE_NAMES[map.type]}, ${map.players} ${map.players === 1 ? "player" : "players"}, ${map.biome}, ${w}\u00a0x\u00a0${height}\u00a0m`),
      h("p", { class: "legend" },
        h("span", {}, h("i", { class: "pt req" }), `${map.requisition.length} requisition`),
        h("span", {}, h("i", { class: "pt pow" }), `${map.power.length} power`)),
      h("p", { class: "flavour" }, map.text),
      h("p", { class: "goal" }, GOALS[map.type]),
    ),
    state.phase === "banning" && isPlaying(state, session.me) &&
      h("button", { class: "btn ban", "data-key": "ban", disabled: !myTurn || banned || busy, onclick: () => act({ type: "ban", map: selected, turn: state.bans.length }) }, label),
  );
}

function flipOverlay(state) {
  const winner = state.order[0];
  const loser = state.order.find((p) => p.team !== winner.team);
  const teams = state.settings.players > 2;
  const face = (p) => (!p ? "Empty" : teams ? teamName(p.team) : p.name);
  const elapsed = FLIP_MS - Math.max(0, flipUntil - Date.now());
  return h("div", { class: "flip", role: "status", style: { "--delay": `-${elapsed}ms`, "--time": `${FLIP_MS}ms` } },
    h("div", { class: "coin" }, h("div", { class: "face front" }, face(winner)), h("div", { class: "face back" }, face(loser))),
    h("p", {}, `${flipWinner(state)} won the coin flip and bans first`),
  );
}

// Uses the largest tiles that show every map. Past 25 maps the tiles stay at the 5 by 5 size and the grid scrolls.
function fitGrid() {
  const el = app.querySelector(".grid:not(.empty)");
  if (!el || matchMedia("(max-width: 900px)").matches) return el?.style.removeProperty("--tile");
  const count = Math.min(el.children.length, 25);
  const gap = 8;
  const style = getComputedStyle(el);
  const width = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const height = el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  let best = { size: 0, cols: 5 };
  for (let cols = 1; cols <= 5; cols++) {
    const rows = Math.ceil(count / cols);
    const size = Math.floor(Math.min((width - gap * (cols - 1)) / cols, ((height - gap * (rows - 1)) / rows) * 1.5));
    if (size > best.size) best = { size, cols };
  }
  el.style.setProperty("--tile", best.size + "px");
  el.style.setProperty("--cols", best.cols);
}

addEventListener("resize", fitGrid);
addEventListener("hashchange", () => location.reload());
document.addEventListener("click", (e) => {
  if (openMenu && !e.composedPath().some((n) => n.classList?.contains("menu"))) {
    openMenu = null;
    draw(true);
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && openMenu) {
    openMenu = null;
    draw(true);
  }
});

dropOldLobbies();
sendSavedRounds();
const invited = parseCode(location.hash);
// Reloading the page goes straight back into the lobby.
if (invited && tab.get("active") === invited && local.get("name")) enter(invited);
else home();
