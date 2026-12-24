import { SERIES, mapName } from "./lobby.js";

export const format = (r) => `${r.playerCount / 2}v${r.playerCount / 2} BO${r.bestOf}`;

export const matches = (round, text) => {
  const find = text.trim().toLowerCase();
  const words = [
    ...round.players.map((p) => p.name),
    ...round.observers,
    ...round.bans.map((b) => mapName(b.map)),
    ...round.mapsLeft.map(mapName),
  ];
  return !find || words.some((w) => w.toLowerCase().includes(find));
};

export function filterRounds(rounds, { players = 0, days = 0, solo = false }, now = Date.now()) {
  return rounds.filter(
    (r) =>
      (!players || r.playerCount === players) &&
      (!days || r.finishedAt >= now - days * 24 * 3600 * 1000) &&
      // A round with an empty side is someone trying the site out, not a real match.
      (solo || new Set(r.players.map((p) => p.team)).size === 2),
  );
}

const tally = () => ({ pool: 0, banned: 0 });
export const percent = ({ pool, banned }) => (pool ? (banned / pool) * 100 : null);

// A map's ban rate counts only rounds that had the map in the pool, so maps from other pools do not skew it.
export function mapStats(rounds) {
  const newRow = (map) => ({ map, overall: tally(), series: Object.fromEntries(SERIES.map((n) => [n, tally()])), first: 0, turns: 0 });
  const rows = new Map();
  const average = newRow(null);
  const counts = Object.fromEntries(SERIES.map((n) => [n, 0]));
  for (const r of rounds) {
    counts[r.bestOf]++;
    const turns = new Map(r.bans.map((b, i) => [b.map, i + 1]));
    for (const map of [...turns.keys(), ...r.mapsLeft]) {
      if (!rows.has(map)) rows.set(map, newRow(map));
      const turn = turns.get(map);
      for (const row of [rows.get(map), average]) {
        for (const t of [row.overall, row.series[r.bestOf]]) {
          t.pool++;
          if (turn) t.banned++;
        }
        if (turn) row.turns += turn;
        if (turn === 1) row.first++;
      }
    }
  }
  return { rounds: rounds.length, counts, rows: [...rows.values()], average };
}

// One set of stats for each player count that has rounds, then all of them together if there is more than one.
export function statGroups(rounds) {
  const groups = [2, 4, 6]
    .map((n) => ({ label: `${n / 2}v${n / 2}`, stats: mapStats(rounds.filter((r) => r.playerCount === n)) }))
    .filter((g) => g.stats.rounds);
  return groups.length > 1 ? [...groups, { label: "All player counts", stats: mapStats(rounds) }] : groups;
}

export const firstPercent = (row) => (row.overall.pool ? (row.first / row.overall.pool) * 100 : null);
export const averageTurn = (row) => (row.overall.banned ? row.turns / row.overall.banned : null);

// Spreadsheets run cells that start with these characters as formulas, and names come from strangers.
const cell = (value) => {
  const text = String(value);
  return `"${(/^[=+\-@\t\r]/.test(text) ? "'" + text : text).replaceAll('"', '""')}"`;
};

const sheet = (rows) => "\ufeff" + rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
const time = (ms) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const team = (r, t) => r.players.filter((p) => p.team === t).map((p) => p.name).join(", ");

export function toCsv(rounds) {
  const head = ["Started (UTC)", "Finished (UTC)", "Format", "Team A", "Team B", "Won coin flip", "Observers", "Bans in order", "Maps left"];
  return sheet([
    head,
    ...rounds.map((r) => [
      time(r.startedAt), time(r.finishedAt), format(r), team(r, 0), team(r, 1), team(r, r.firstTeam), r.observers.join(", "),
      r.bans.map((b, i) => `${i + 1}. ${mapName(b.map)} (${r.players[b.player].name})`).join("; "),
      r.mapsLeft.map(mapName).join(", "),
    ]),
  ]);
}

// One row for each map in each round, banned or not. "Banned" is 1 or 0, so its average in a pivot table is the ban rate.
export function toMapCsv(rounds) {
  const head = ["Round ID", "Finished (UTC)", "Players", "Best of", "Map", "Banned", "Ban number", "Banned by", "Banned by coin flip winner"];
  return sheet([
    head,
    ...rounds.flatMap((r) => {
      const start = [r.id, time(r.finishedAt), `${r.playerCount / 2}v${r.playerCount / 2}`, r.bestOf];
      return [
        ...r.bans.map((b, i) => {
          const by = r.players[b.player];
          return [...start, mapName(b.map), 1, i + 1, by.name, by.team === r.firstTeam ? 1 : 0];
        }),
        ...r.mapsLeft.map((m) => [...start, mapName(m), 0, "", "", ""]),
      ];
    }),
  ]);
}

export function toStatsCsv(groups) {
  const number = (v) => (v === null ? "" : v.toFixed(1));
  const cells = (label, row, name) => [
    label, name, number(percent(row.overall)), row.overall.banned, row.overall.pool,
    ...SERIES.flatMap((n) => [number(percent(row.series[n])), row.series[n].banned, row.series[n].pool]),
    number(firstPercent(row)), number(averageTurn(row)),
  ];
  const head = ["Players", "Map", ...["Overall", ...SERIES.map((n) => `BO${n}`)].flatMap((n) => [`${n} ban %`, `${n} bans`, `${n} rounds in pool`]), "Banned first %", "Average ban number"];
  return sheet([
    head,
    ...groups.flatMap(({ label, stats }) => [
      ...[...stats.rows].sort((a, b) => percent(b.overall) - percent(a.overall)).map((r) => cells(label, r, mapName(r.map))),
      cells(label, stats.average, "All maps together"),
    ]),
  ]);
}
