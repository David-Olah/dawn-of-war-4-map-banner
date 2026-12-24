import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker, { checkRound } from "../worker/index.js";
import { applyAction, currentTurn, mapsLeft, newLobby, roundRecord } from "../site/js/lobby.js";
import { averageTurn, filterRounds, firstPercent, mapStats, matches, percent, statGroups, toCsv, toMapCsv, toStatsCsv } from "../site/js/history-data.js";

const KEY = "a long test password é";

function setup(extra = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../worker/migrations/0001_rounds.sql", import.meta.url), "utf8"));
  // The small part of the D1 interface that the worker uses.
  const DB = {
    prepare(sql) {
      let args = [];
      const statement = {
        bind: (...a) => ((args = a), statement),
        first: async () => db.prepare(sql).get(...args),
        all: async () => ({ results: db.prepare(sql).all(...args) }),
        run: async () => db.prepare(sql).run(...args),
      };
      return statement;
    },
  };
  const env = { DB, HISTORY_KEY: KEY, ...extra };
  const call = async (path, { key, body, ...init } = {}) => {
    const headers = {};
    if (key !== undefined) headers.authorization = "Bearer " + encodeURIComponent(key);
    if (body) headers["content-type"] = "application/json";
    const res = await worker.fetch(new Request("https://x.test/api/rounds" + path, { ...init, headers, body: body && (typeof body === "string" ? body : JSON.stringify(body)) }), env);
    return { status: res.status, body: await res.json() };
  };
  return { call, add: (body) => call("", { method: "POST", body }), list: (path = "") => call(path, { key: KEY }) };
}

function playRound() {
  const s = newLobby("host", "Host");
  const act = (from, a, flip) => assert.equal(applyAction(s, from, a, flip), null);
  for (const n of ["ann", "early", "never"]) act(n, { type: "join", name: n });
  act("ann", { type: "sit", seat: 3 });
  act("host", { type: "kick", id: "never" });
  act("host", { type: "start" }, () => 1);
  act("late", { type: "join", name: "late" });
  act("host", { type: "kick", id: "early" });
  while (s.phase === "banning") act(currentTurn(s).id, { type: "ban", map: mapsLeft(s)[0], turn: s.bans.length });
  act("after", { type: "join", name: "after" });
  return { s, record: roundRecord(s) };
}

test("a record names the players, everyone who watched, and who banned what", () => {
  const { record } = playRound();
  assert.deepEqual(record.players, [{ name: "ann", team: 1 }, { name: "Host", team: 0 }]);
  assert.deepEqual(record.observers, ["early", "late"]);
  assert.equal(record.bans.length, 9);
  assert.deepEqual(record.bans.slice(0, 2).map((b) => b.player), [0, 1]);
  assert.equal(record.mapsLeft.length, 3);
});

test("a second round in the same lobby gets its own record", () => {
  const { s, record } = playRound();
  assert.equal(applyAction(s, "host", { type: "reset" }), null);
  assert.equal(applyAction(s, "host", { type: "start" }), null);
  assert.notEqual(s.roundId, record.id);
  assert.equal(s.round, 2);
});

test("a round is stored once even if it is sent twice", async () => {
  const { add, list } = setup();
  const { record } = playRound();
  assert.equal((await add(record)).status, 201);
  assert.equal((await add(record)).status, 201);
  const { body } = await list();
  assert.deepEqual(body.rounds, [record]);
});

test("the history needs the right password", async () => {
  const { add, call } = setup();
  await add(playRound().record);
  assert.equal((await call("")).status, 401);
  assert.equal((await call("", { key: "wrong" })).status, 401);
  assert.equal((await call("/" + crypto.randomUUID(), { method: "DELETE" })).status, 401);
  assert.equal((await call("", { key: KEY })).status, 200);
  for (const HISTORY_KEY of [undefined, "", "short"]) {
    assert.equal((await setup({ HISTORY_KEY }).call("", { key: HISTORY_KEY ?? "" })).status, 503);
  }
});

test("a round can be deleted", async () => {
  const { add, call, list } = setup();
  const { record } = playRound();
  await add(record);
  assert.equal((await call("/" + record.id, { method: "DELETE", key: KEY })).status, 200);
  assert.deepEqual((await list()).body.rounds, []);
});

test("paging returns every round once, newest first, even at the same time", async () => {
  const { add, list } = setup();
  const { record } = playRound();
  for (let i = 0; i < 230; i++) await add({ ...record, id: crypto.randomUUID(), finishedAt: record.finishedAt - Math.floor(i / 150) });
  const seen = [];
  let next = "";
  do {
    const { body } = await list(next && "?before=" + next);
    seen.push(...body.rounds);
    next = body.next;
  } while (next);
  assert.equal(new Set(seen.map((r) => r.id)).size, 230);
  assert.equal(seen.length, 230);
  assert.ok(seen.every((r, i) => !i || r.finishedAt <= seen[i - 1].finishedAt));
});

test("rounds that could not have happened are refused", async () => {
  const { add } = setup();
  const { record } = playRound();
  const bad = [
    { id: "x" }, { playerCount: 3 }, { bestOf: 2 }, { players: [] }, { firstTeam: 2 }, { observers: Array(101).fill("a") }, { observers: [5] },
    { bans: [] }, { mapsLeft: ["steel-edge"] }, { bans: [{ map: "nowhere", player: 0 }] }, { bans: [record.bans[0], record.bans[0]] },
    { bans: [{ map: record.bans[0].map, player: 2 }] }, { players: [{ name: 5, team: 0 }, { name: "a", team: 1 }] },
  ];
  for (const patch of bad) assert.equal(checkRound({ ...record, ...patch }), null, JSON.stringify(patch));
  for (const body of ["null", "[]", "{", "5"]) assert.equal((await add(body)).status, 400);
  assert.equal((await add("x".repeat(20001))).status, 413);
});

test("wrong clocks and long names are cleaned up", () => {
  const { record } = playRound();
  const now = Date.now();
  const r = checkRound({ ...record, finishedAt: 5, startedAt: now * 2, observers: ["a".repeat(500), " \n "] }, now);
  assert.equal(r.finishedAt, now);
  assert.equal(r.startedAt, now);
  assert.deepEqual(r.observers, ["a".repeat(24), "Player"]);
});

test("too many requests are turned away", async () => {
  const { add } = setup({ LIMITER: { limit: async () => ({ success: false }) } });
  assert.equal((await add(playRound().record)).status, 429);
});

test("search and the spreadsheet cover the record", () => {
  const { record } = playRound();
  assert.ok(matches(record, "ANN") && matches(record, "late") && matches(record, "steel edge") && !matches(record, "zzz"));
  const csv = toCsv([{ ...record, observers: ['=1+1"x'] }]);
  assert.ok(csv.includes(`"'=1+1""x"`));
  assert.equal(csv.trim().split("\r\n").length, 2);
});

const sample = (bestOf, banned, left, extra = {}) => ({
  id: crypto.randomUUID(), startedAt: 0, finishedAt: 0, playerCount: 2, bestOf, firstTeam: 0, observers: [],
  players: [{ name: "a", team: 0 }, { name: "b", team: 1 }], bans: banned.map((map, i) => ({ map, player: i % 2 })), mapsLeft: left, ...extra,
});
const rounds = [
  sample(1, ["steel-edge", "grey-lake"], ["impact-zone"]),
  sample(1, ["grey-lake", "impact-zone"], ["steel-edge"]),
  sample(3, ["steel-edge"], ["grey-lake", "impact-zone", "riven-ground"]),
];

test("ban rates are worked out per format, overall, and only for rounds with the map in the pool", () => {
  const stats = mapStats(rounds);
  const row = (id) => stats.rows.find((r) => r.map === id);
  const steel = row("steel-edge");
  assert.equal(percent(steel.series[1]), 50);
  assert.equal(percent(steel.series[3]), 100);
  assert.equal(percent(steel.series[5]), null);
  assert.deepEqual(steel.overall, { pool: 3, banned: 2 });
  assert.equal(Math.round(firstPercent(steel)), 67);
  assert.equal(averageTurn(steel), 1);
  assert.equal(averageTurn(row("grey-lake")), 1.5);
  assert.deepEqual(row("riven-ground").overall, { pool: 1, banned: 0 });
  assert.equal(averageTurn(row("riven-ground")), null);
  assert.deepEqual(stats.average.overall, { pool: 10, banned: 5 });
  assert.deepEqual(stats.counts, { 1: 2, 3: 1, 5: 0, 7: 0 });
});

test("filters cover player count, dates, and solo rounds", () => {
  const day = 24 * 3600 * 1000;
  const now = 100 * day;
  const list = [
    sample(1, ["steel-edge"], ["grey-lake"], { finishedAt: now - day }),
    sample(1, ["steel-edge"], ["grey-lake"], { finishedAt: now - 10 * day, playerCount: 4 }),
    sample(1, ["steel-edge"], ["grey-lake"], { finishedAt: now, players: [{ name: "a", team: 0 }] }),
  ];
  assert.equal(filterRounds(list, {}, now).length, 2);
  assert.equal(filterRounds(list, { solo: true }, now).length, 3);
  assert.equal(filterRounds(list, { days: 7 }, now).length, 1);
  assert.equal(filterRounds(list, { players: 4 }, now).length, 1);
});

test("the pivot table sheet averages to the same ban rate as the page", () => {
  const lines = toMapCsv(rounds).trim().split("\r\n").slice(1).map((l) => l.slice(1, -1).split('","'));
  assert.equal(lines.length, 10);
  const steel = lines.filter((l) => l[4] === "Steel Edge").map((l) => Number(l[5]));
  assert.equal((steel.reduce((a, b) => a + b) / steel.length) * 100, percent(mapStats(rounds).rows.find((r) => r.map === "steel-edge").overall));
  const table = toStatsCsv(statGroups(rounds)).trim().split("\r\n");
  assert.equal(table.length, 6);
  assert.ok(table[1].startsWith('"1v1","Steel Edge","66.7","2","3","50.0","1","2","100.0","1","1",""'));
});

test("stats are split by player count, with a combined group when there is more than one", () => {
  const mixed = [...rounds, sample(1, ["steel-edge"], ["grey-lake"], { playerCount: 4 })];
  const groups = statGroups(mixed);
  assert.deepEqual(groups.map((g) => [g.label, g.stats.rounds]), [["1v1", 3], ["2v2", 1], ["All player counts", 4]]);
  const steel = groups.map((g) => g.stats.rows.find((r) => r.map === "steel-edge").overall);
  assert.deepEqual(steel, [{ pool: 3, banned: 2 }, { pool: 1, banned: 1 }, { pool: 4, banned: 3 }]);
  assert.deepEqual(statGroups(rounds).map((g) => g.label), ["1v1"]);
  assert.deepEqual(statGroups([]), []);
});
