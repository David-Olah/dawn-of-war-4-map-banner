import { MAP_BY_ID } from "../site/js/maps.js";
import { MAX_SEEN, PLAYER_COUNTS, SERIES, cleanName } from "../site/js/lobby.js";

const MAX_BODY = 20000;
const MAX_PER_DAY = 3000;
const DAY = 24 * 3600 * 1000;
const PAGE = 100;
const MIN_KEY = 12;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });

const isInt = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;

// Anyone can call this address, so only rounds that could really have happened are kept.
export function checkRound(input, now = Date.now()) {
  if (!input || typeof input !== "object") return null;
  const { id, round, startedAt, finishedAt, playerCount, bestOf, firstTeam, players, observers, bans, mapsLeft } = input;
  if (typeof id !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return null;
  if (!PLAYER_COUNTS.includes(playerCount) || !SERIES.includes(bestOf) || !isInt(round, 1, 100000)) return null;
  if (!Array.isArray(players) || !isInt(players.length, 1, playerCount)) return null;
  if (!players.every((p) => p && typeof p.name === "string" && (p.team === 0 || p.team === 1))) return null;
  if (!players.some((p) => p.team === firstTeam)) return null;
  if (!Array.isArray(observers) || observers.length > MAX_SEEN || !observers.every((n) => typeof n === "string")) return null;
  if (!Array.isArray(bans) || !Array.isArray(mapsLeft) || bans.length < 1 || mapsLeft.length !== bestOf) return null;
  if (!bans.every((b) => b && isInt(b.player, 0, players.length - 1))) return null;
  const maps = [...bans.map((b) => b.map), ...mapsLeft];
  if (new Set(maps).size !== maps.length || !maps.every((m) => MAP_BY_ID.has(m))) return null;
  // Clocks can be wrong, so times outside the last week are replaced with the time of arrival.
  const end = isInt(finishedAt, now - 8 * DAY, now + 60000) ? finishedAt : now;
  return {
    id,
    round,
    startedAt: isInt(startedAt, end - DAY, end) ? startedAt : end,
    finishedAt: end,
    playerCount,
    bestOf,
    firstTeam,
    players: players.map((p) => ({ name: cleanName(p.name), team: p.team })),
    observers: observers.map(cleanName),
    bans: bans.map((b) => ({ map: b.map, player: b.player })),
    mapsLeft,
  };
}

async function sameText(a, b) {
  const hash = async (t) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)));
  const [x, y] = [await hash(a), await hash(b)];
  return x.reduce((diff, v, i) => diff | (v ^ y[i]), 0) === 0;
}

async function addRound(request, env) {
  if (request.headers.get("content-type") !== "application/json") return json({ error: "Send JSON." }, 415);
  const text = await request.text();
  if (text.length > MAX_BODY) return json({ error: "Too large." }, 413);
  let round = null;
  try {
    round = checkRound(JSON.parse(text));
  } catch {}
  if (!round) return json({ error: "That round is not valid." }, 400);
  const today = await env.DB.prepare("SELECT COUNT(*) AS n FROM rounds WHERE finished_at > ?").bind(Date.now() - DAY).first();
  if (today.n >= MAX_PER_DAY) return json({ error: "Too many rounds today." }, 429);
  await env.DB.prepare("INSERT OR IGNORE INTO rounds (id, finished_at, data) VALUES (?, ?, ?)")
    .bind(round.id, round.finishedAt, JSON.stringify(round))
    .run();
  return json({ ok: true }, 201);
}

async function listRounds(url, env) {
  const cursor = /^(\d{1,16})_([0-9a-f-]{36})$/.exec(url.searchParams.get("before") ?? "");
  const { results } = await env.DB.prepare(
    `SELECT id, finished_at, data FROM rounds
     WHERE finished_at < ?1 OR (finished_at = ?1 AND id < ?2)
     ORDER BY finished_at DESC, id DESC LIMIT ?3`,
  )
    .bind(cursor ? Number(cursor[1]) : Number.MAX_SAFE_INTEGER, cursor ? cursor[2] : "", PAGE + 1)
    .all();
  const rows = results.slice(0, PAGE);
  const last = rows.at(-1);
  return json({
    rounds: rows.map((r) => JSON.parse(r.data)),
    next: results.length > PAGE ? `${last.finished_at}_${last.id}` : null,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const caller = request.headers.get("cf-connecting-ip") ?? "local";
    const allowed = async (key) => !env.LIMITER || (await env.LIMITER.limit({ key })).success;

    if (url.pathname === "/api/rounds" && request.method === "POST") {
      if (!(await allowed("add:" + caller))) return json({ error: "Too many requests." }, 429);
      return addRound(request, env);
    }

    const single = /^\/api\/rounds\/([0-9a-f-]{36})$/.exec(url.pathname);
    const list = url.pathname === "/api/rounds" && request.method === "GET";
    if (list || (single && request.method === "DELETE")) {
      if (!env.HISTORY_KEY || env.HISTORY_KEY.length < MIN_KEY) {
        return json({ error: `The history password is not set, or is shorter than ${MIN_KEY} characters.` }, 503);
      }
      const given = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
      let key = "";
      try {
        key = decodeURIComponent(given);
      } catch {}
      if (!(await sameText(key, env.HISTORY_KEY))) {
        if (!(await allowed("login:" + caller))) return json({ error: "Too many tries. Wait a minute." }, 429);
        return json({ error: "That password is not right." }, 401);
      }
      if (list) return listRounds(url, env);
      await env.DB.prepare("DELETE FROM rounds WHERE id = ?").bind(single[1]).run();
      return json({ ok: true });
    }
    return json({ error: "Not found." }, 404);
  },
};
