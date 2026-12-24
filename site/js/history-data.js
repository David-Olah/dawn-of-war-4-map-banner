import { mapName } from "./lobby.js";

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

export function countBans(rounds) {
  const counts = new Map();
  for (const r of rounds) for (const b of r.bans) counts.set(b.map, (counts.get(b.map) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || mapName(a[0]).localeCompare(mapName(b[0])));
}

// Spreadsheets run cells that start with these characters as formulas, and names come from strangers.
const cell = (value) => {
  const text = String(value);
  return `"${(/^[=+\-@\t\r]/.test(text) ? "'" + text : text).replaceAll('"', '""')}"`;
};

export function toCsv(rounds) {
  const head = ["Started (UTC)", "Finished (UTC)", "Format", "Team A", "Team B", "Won coin flip", "Observers", "Bans in order", "Maps left"];
  const team = (r, t) => r.players.filter((p) => p.team === t).map((p) => p.name).join(", ");
  const time = (ms) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
  const rows = rounds.map((r) => [
    time(r.startedAt), time(r.finishedAt), format(r), team(r, 0), team(r, 1), team(r, r.firstTeam), r.observers.join(", "),
    r.bans.map((b, i) => `${i + 1}. ${mapName(b.map)} (${r.players[b.player].name})`).join("; "),
    r.mapsLeft.map(mapName).join(", "),
  ]);
  return "\ufeff" + [head, ...rows].map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}
