import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { MAPS } from "../site/js/maps.js";
import { applyAction, bansFor, currentTurn, mapsLeft, newLobby, openSeats, poolFor, startProblem } from "../site/js/lobby.js";

const lobby = (...names) => {
  const s = newLobby("host", "Host");
  for (const n of names) assert.equal(applyAction(s, n, { type: "join", name: n }), null);
  return s;
};
const ok = (s, from, action, flip) => assert.equal(applyAction(s, from, action, flip), null);
const refused = (s, from, action) => {
  const before = structuredClone(s);
  assert.equal(typeof applyAction(s, from, action), "string");
  assert.deepEqual(s, before);
};

test("the default pool is the twelve 1v1 annihilation maps", () => {
  assert.equal(poolFor(newLobby("h", "H").settings.filters).length, 12);
});

test("every map has a tile and a layout image", () => {
  for (const m of MAPS) for (const dir of ["tiles", "layouts"]) {
    assert.ok(existsSync(new URL(`../site/img/${dir}/${m.id}.webp`, import.meta.url)), `${dir}/${m.id}`);
  }
});

test("people join as observers and can take an empty slot", () => {
  const s = lobby("ann", "bob");
  assert.equal(s.seats.includes("ann"), false);
  refused(s, "ann", { type: "sit", seat: 0 });
  ok(s, "ann", { type: "sit", seat: 3 });
  refused(s, "bob", { type: "sit", seat: 3 });
  refused(s, "bob", { type: "sit", seat: 1 });
  ok(s, "ann", { type: "stand" });
  ok(s, "bob", { type: "sit", seat: 3 });
});

test("only the host can change settings, move, kick, start, or reset", () => {
  const s = lobby("ann", "bob");
  for (const a of [
    { type: "settings", patch: { bestOf: 1 } }, { type: "move", id: "bob", seat: 3 },
    { type: "kick", id: "bob" }, { type: "start" }, { type: "reset" }, { type: "allow", id: "bob" },
  ]) refused(s, "ann", a);
  ok(s, "host", { type: "move", id: "bob", seat: 3 });
  ok(s, "host", { type: "move", id: "bob", seat: null });
});

test("a kicked person cannot rejoin until the host allows it", () => {
  const s = lobby("ann");
  ok(s, "ann", { type: "sit", seat: 3 });
  ok(s, "host", { type: "kick", id: "ann" });
  assert.equal(s.seats[3], null);
  refused(s, "ann", { type: "join", name: "ann" });
  ok(s, "host", { type: "allow", id: "ann" });
  ok(s, "ann", { type: "join", name: "ann" });
  refused(s, "host", { type: "kick", id: "host" });
});

test("lowering the player count sends extra players to the observers", () => {
  const s = lobby("a", "b", "c");
  ok(s, "host", { type: "settings", patch: { players: 6 } });
  assert.equal(openSeats(s.settings).length, 6);
  assert.deepEqual(s.settings.filters.players, [6]);
  ok(s, "a", { type: "sit", seat: 1 });
  ok(s, "b", { type: "sit", seat: 3 });
  ok(s, "host", { type: "settings", patch: { players: 2 } });
  assert.deepEqual(s.seats, ["host", null, null, "b", null, null]);
});

for (const [bestOf, bans] of [[1, 11], [3, 9], [5, 7], [7, 5]]) {
  test(`best of ${bestOf} takes ${bans} bans, alternating`, () => {
    const s = lobby("ann");
    ok(s, "ann", { type: "sit", seat: 3 });
    ok(s, "host", { type: "settings", patch: { bestOf } });
    ok(s, "host", { type: "start" }, () => 1);
    const by = [];
    while (s.phase === "banning") {
      const id = currentTurn(s).id;
      const other = id === "ann" ? "host" : "ann";
      refused(s, other, { type: "ban", map: mapsLeft(s)[0], turn: s.bans.length });
      ok(s, id, { type: "ban", map: mapsLeft(s)[0], turn: s.bans.length });
      by.push(id);
    }
    assert.equal(by.length, bans);
    assert.ok(by.every((id, i) => id === (i % 2 ? "host" : "ann")));
    assert.equal(mapsLeft(s).length, 12 - bans);
  });
}

test("team games alternate between teams and rotate through every player", () => {
  const s = lobby("a", "b", "c");
  ok(s, "host", { type: "settings", patch: { players: 4 } });
  for (const [id, n] of [["a", 1], ["b", 3], ["c", 4]]) ok(s, id, { type: "sit", seat: n });
  ok(s, "host", { type: "start" }, () => 0);
  assert.deepEqual(s.order.map((p) => p.id), ["host", "b", "a", "c"]);
});

test("banned maps, unknown maps, and stale turns are refused", () => {
  const s = lobby("ann");
  ok(s, "ann", { type: "sit", seat: 3 });
  ok(s, "host", { type: "start" }, () => 0);
  ok(s, "host", { type: "ban", map: "steel-edge", turn: 0 });
  refused(s, "ann", { type: "ban", map: "steel-edge", turn: 1 });
  refused(s, "ann", { type: "ban", map: "badzones", turn: 1 });
  refused(s, "ann", { type: "ban", map: "grey-lake", turn: 0 });
  refused(s, "ann", { type: "stand" });
  refused(s, "host", { type: "settings", patch: { bestOf: 1 } });
  refused(s, "host", { type: "kick", id: "ann" });
});

test("one player alone wins the flip and takes every ban", () => {
  for (const side of [0, 1]) {
    const s = lobby();
    ok(s, "host", { type: "start" }, () => side);
    assert.equal(s.firstTeam, 0);
    while (s.phase === "banning") ok(s, "host", { type: "ban", map: mapsLeft(s)[0], turn: s.bans.length });
    assert.equal(s.bans.length, 9);
  }
});

test("uneven teams still alternate", () => {
  const s = lobby("a", "b", "c", "d");
  ok(s, "host", { type: "settings", patch: { players: 6 } });
  ok(s, "host", { type: "settings", patch: { bestOf: 1 } });
  for (const [id, n] of [["a", 1], ["b", 2], ["c", 3], ["d", 5]]) ok(s, id, { type: "sit", seat: n });
  ok(s, "host", { type: "start" }, () => 1);
  assert.deepEqual(s.order.map((p) => p.id), ["c", "host", "d", "a", "c", "b", "d", "host", "c", "a", "d", "b"]);
});

test("starting needs a player and a big enough pool", () => {
  const s = lobby("ann");
  ok(s, "host", { type: "stand" });
  assert.match(startProblem(s), /At least one/);
  refused(s, "host", { type: "start" });
  ok(s, "ann", { type: "sit", seat: 3 });
  ok(s, "host", { type: "settings", patch: { filters: { types: ["domination"], biomes: [], players: [2] } } });
  assert.match(startProblem(s), /1 map,/);
  refused(s, "host", { type: "start" });
  ok(s, "host", { type: "settings", patch: { filters: { types: [], biomes: [], players: [] } } });
  assert.equal(bansFor(s.settings, poolFor(s.settings.filters).length), 31);
});

test("malformed actions are refused", () => {
  const s = lobby("ann");
  for (const a of [null, 5, {}, { type: "sit" }, { type: "sit", seat: "0" }, { type: "sit", seat: -1 }]) refused(s, "ann", a);
  for (const a of [
    { type: "settings" }, { type: "settings", patch: { players: 3 } }, { type: "settings", patch: { filters: {} } },
    { type: "move", id: "__proto__", seat: 3 }, { type: "kick", id: "nobody" },
  ]) refused(s, "host", a);
});
