import { MAPS, MAP_BY_ID } from "./maps.js";

export const MATCH_TYPES = ["annihilation", "domination", "maelstrom", "defence"];
export const BIOMES = [...new Set(MAPS.map((m) => m.biome))].sort();
export const PLAYER_COUNTS = [2, 4, 6];
export const SERIES = [1, 3, 5, 7];

const SEATS_PER_TEAM = 3;
const MAX_MEMBERS = 60;
export const MAX_SEEN = 100;

export const defaultFilters = (players) => ({ types: ["annihilation"], biomes: [], players: [players] });

export function newLobby(hostId, hostName) {
  const state = {
    phase: "lobby",
    hostId,
    settings: { players: 2, bestOf: 3, filters: defaultFilters(2) },
    members: {},
    // Seats 0-2 are team A and 3-5 are team B, so changing the player count never moves anyone across teams.
    seats: Array(SEATS_PER_TEAM * 2).fill(null),
    removed: {},
    round: 0,
    roundId: null,
    startedAt: 0,
    // Everyone who was present at any point since the round started, by id.
    seen: {},
    firstTeam: null,
    pool: [],
    order: [],
    bans: [],
    bansNeeded: 0,
  };
  state.members[hostId] = { name: cleanName(hostName) };
  state.seats[0] = hostId;
  return state;
}

export function cleanName(name) {
  const text = String(name ?? "").replace(/[\p{C}\s]+/gu, " ").trim();
  return [...text].slice(0, 24).join("") || "Player";
}

export const teamOf = (seat) => (seat < SEATS_PER_TEAM ? 0 : 1);

export function openSeats(settings) {
  const perTeam = settings.players / 2;
  return [0, 1].flatMap((team) => Array.from({ length: perTeam }, (_, i) => team * SEATS_PER_TEAM + i));
}

export function poolFor(filters) {
  const passes = (list, value) => list.length === 0 || list.includes(value);
  return MAPS.filter(
    (m) => passes(filters.types, m.type) && passes(filters.biomes, m.biome) && passes(filters.players, m.players),
  ).map((m) => m.id);
}

export function bansFor(settings, poolSize) {
  return poolSize - settings.bestOf;
}

export const emptySeats = (state) => openSeats(state.settings).filter((s) => !state.seats[s]).length;

export function startProblem(state) {
  const { settings } = state;
  if (emptySeats(state) === settings.players) return "At least one person needs to be in a player slot.";
  const size = poolFor(settings.filters).length;
  if (bansFor(settings, size) < 1) {
    return `The pool has ${size} ${size === 1 ? "map" : "maps"}, which is not enough for a best of ${settings.bestOf} with bans.`;
  }
  return null;
}

export const currentTurn = (state) =>
  state.phase === "banning" ? state.order[state.bans.length % state.order.length] : null;

export const mapsLeft = (state) => {
  const banned = new Set(state.bans.map((b) => b.map));
  return state.pool.filter((id) => !banned.has(id));
};

const validSubset = (value, allowed) =>
  Array.isArray(value) && new Set(value).size === value.length && value.every((v) => allowed.includes(v));

function changeSettings(state, patch) {
  if (!patch || typeof patch !== "object") return "That setting is not valid.";
  const next = structuredClone(state.settings);
  if ("players" in patch) {
    if (!PLAYER_COUNTS.includes(patch.players)) return "That player count is not available.";
    next.players = patch.players;
    next.filters.players = [patch.players];
  }
  if ("bestOf" in patch) {
    if (!SERIES.includes(patch.bestOf)) return "That series length is not available.";
    next.bestOf = patch.bestOf;
  }
  if ("filters" in patch) {
    const f = patch.filters;
    if (!f || !validSubset(f.types, MATCH_TYPES) || !validSubset(f.biomes, BIOMES) || !validSubset(f.players, PLAYER_COUNTS)) {
      return "That map filter is not valid.";
    }
    next.filters = { types: [...f.types], biomes: [...f.biomes], players: [...f.players] };
  }
  state.settings = next;
  const open = openSeats(next);
  state.seats = state.seats.map((id, seat) => (open.includes(seat) ? id : null));
  return null;
}

function seat(state, id, target) {
  if (!openSeats(state.settings).includes(target)) return "That slot is not open.";
  if (state.seats[target] && state.seats[target] !== id) return "Someone is already in that slot.";
  unseat(state, id);
  state.seats[target] = id;
  return null;
}

function unseat(state, id) {
  state.seats = state.seats.map((s) => (s === id ? null : s));
}

export function dropMember(state, id) {
  unseat(state, id);
  delete state.members[id];
}

export function isPlaying(state, id) {
  return state.phase === "lobby" ? state.seats.includes(id) : state.order.some((p) => p.id === id);
}

function coinFlip() {
  return crypto.getRandomValues(new Uint8Array(1))[0] & 1;
}

// One full cycle of turns. Teams always alternate, so on uneven teams the smaller side's players
// come up more often. With nobody on the other side, the players present take every turn.
function banOrder(first, second) {
  if (!second.length) return first;
  let turns = Math.max(first.length, second.length);
  while (turns % first.length || turns % second.length) turns++;
  return Array.from({ length: turns }, (_, i) => [first[i % first.length], second[i % second.length]]).flat();
}

function start(state, flip) {
  const problem = startProblem(state);
  if (problem) return problem;
  const open = openSeats(state.settings);
  const teams = [0, 1].map((team) =>
    open.filter((s) => teamOf(s) === team && state.seats[s]).map((s) => ({ id: state.seats[s], name: state.members[state.seats[s]].name, team })),
  );
  const flipped = flip();
  state.firstTeam = teams[flipped].length ? flipped : 1 - flipped;
  state.order = banOrder(teams[state.firstTeam], teams[1 - state.firstTeam]);
  state.pool = poolFor(state.settings.filters);
  state.bansNeeded = bansFor(state.settings, state.pool.length);
  state.bans = [];
  state.round += 1;
  state.roundId = crypto.randomUUID();
  state.startedAt = Date.now();
  state.seen = Object.fromEntries(Object.entries(state.members).map(([id, m]) => [id, m.name]));
  state.phase = "banning";
  return null;
}

// Applies one action in place. Returns null on success or a message for the person who sent it.
export function applyAction(state, from, action, flip = coinFlip) {
  if (!action || typeof action !== "object") return "That action is not valid.";
  const isHost = from === state.hostId;
  const inLobby = state.phase === "lobby";

  if (action.type === "join") {
    if (Object.hasOwn(state.removed, from)) return "The host removed you from this lobby.";
    if (!Object.hasOwn(state.members, from) && Object.keys(state.members).length >= MAX_MEMBERS) return "This lobby is full.";
    state.members[from] = { name: cleanName(action.name) };
    if (state.phase === "banning" && (Object.hasOwn(state.seen, from) || Object.keys(state.seen).length < MAX_SEEN)) {
      state.seen[from] = state.members[from].name;
    }
    return null;
  }
  if (!Object.hasOwn(state.members, from)) return "You are not in this lobby.";

  switch (action.type) {
    case "sit":
      return inLobby ? seat(state, from, action.seat) : "Teams are locked.";
    case "stand":
      if (!inLobby) return "Teams are locked.";
      unseat(state, from);
      return null;
    case "ban": {
      if (state.phase !== "banning") return "Banning is not open.";
      if (action.turn !== state.bans.length) return "That turn has already passed.";
      if (currentTurn(state).id !== from) return "It is not your turn.";
      if (!mapsLeft(state).includes(action.map)) return "That map is not available.";
      state.bans.push({ map: action.map, by: from });
      if (state.bans.length === state.bansNeeded) state.phase = "done";
      return null;
    }
  }

  if (!isHost) return "Only the host can do that.";
  switch (action.type) {
    case "settings":
      return inLobby ? changeSettings(state, action.patch) : "Settings are locked.";
    case "move":
      if (!inLobby) return "Teams are locked.";
      if (!Object.hasOwn(state.members, action.id)) return "That person has left.";
      if (action.seat === null) {
        unseat(state, action.id);
        return null;
      }
      return seat(state, action.id, action.seat);
    case "kick":
      if (action.id === state.hostId) return "The host cannot be removed.";
      if (!Object.hasOwn(state.members, action.id)) return "That person has left.";
      if (!inLobby && isPlaying(state, action.id)) return "Go back to the lobby before removing a player.";
      state.removed[action.id] = state.members[action.id].name;
      dropMember(state, action.id);
      return null;
    case "allow":
      delete state.removed[action.id];
      return null;
    case "start":
      return inLobby ? start(state, flip) : "The bans have already started.";
    case "reset":
      Object.assign(state, { phase: "lobby", firstTeam: null, pool: [], order: [], bans: [], bansNeeded: 0 });
      return null;
    default:
      return "That action is not valid.";
  }
}

// The record kept of a finished round.
export function roundRecord(state) {
  const players = [...new Map(state.order.map((p) => [p.id, p])).values()];
  return {
    id: state.roundId,
    round: state.round,
    startedAt: state.startedAt,
    finishedAt: Date.now(),
    playerCount: state.settings.players,
    bestOf: state.settings.bestOf,
    firstTeam: state.firstTeam,
    players: players.map((p) => ({ name: p.name, team: p.team })),
    observers: Object.keys(state.seen).filter((id) => !players.some((p) => p.id === id)).map((id) => state.seen[id]),
    bans: state.bans.map((b) => ({ map: b.map, player: players.findIndex((p) => p.id === b.by) })),
    mapsLeft: mapsLeft(state),
  };
}

export const mapName = (id) => MAP_BY_ID.get(id)?.name ?? id;
