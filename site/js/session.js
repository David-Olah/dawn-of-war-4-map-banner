import { applyAction, dropMember, isPlaying, newLobby, roundRecord } from "./lobby.js";
import { codeFor, newSalt, openRoom, seal, unseal } from "./secure.js";

const BEAT = 4000;
const OFFLINE_AFTER = 15000;
const DROP_AFTER = 90000;
const RETRY = 1200;
const TRIES = 8;

// Browsers slow page timers to once a minute in background tabs, which would make people look
// offline while they are in the game. Timers inside a worker keep running.
export function startTicker(fn, every) {
  if (typeof Worker === "undefined" || typeof Blob === "undefined" || typeof window === "undefined") {
    const timer = setInterval(fn, every);
    return () => clearInterval(timer);
  }
  const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${every})`], { type: "text/javascript" }));
  const worker = new Worker(url);
  worker.onmessage = fn;
  return () => {
    worker.terminate();
    URL.revokeObjectURL(url);
  };
}

export async function hostLobby({ identity, name, saved, connect, save, onChange, onFinished = () => {} }) {
  const salt = saved?.salt ?? newSalt();
  const code = await codeFor(identity.pub, salt);
  const room = await openRoom(code);
  const state = saved?.state ?? newLobby(identity.id, name);
  // Lobbies saved before rounds were recorded do not have these.
  state.seen ??= {};
  state.roundId ??= crypto.randomUUID();
  state.startedAt ??= Date.now();
  let recorded = state.phase === "done" ? state.roundId : null;
  const acks = saved?.acks ?? {};
  const lastSeen = {};
  let rev = saved?.rev ?? 0;
  let relays = 0;
  let sending = null;
  let closed = false;
  for (const id of Object.keys(state.members)) lastSeen[id] = Date.now();

  const online = () => {
    const now = Date.now();
    return Object.keys(state.members).filter((id) => id === identity.id || now - (lastSeen[id] ?? 0) < OFFLINE_AFTER);
  };
  const persist = () => save({ code, salt, state, acks, rev, at: Date.now() });

  async function broadcast() {
    rev = Math.max(rev + 1, Date.now());
    relay.send(room.topic + "/down", await seal(room, identity, { t: "state", salt, rev, state, acks, online: online() }));
  }
  // Groups bursts, such as several people joining at once, into one update.
  function publish() {
    sending ??= setTimeout(() => {
      sending = null;
      if (!closed) broadcast();
    }, 60);
  }
  function changed() {
    persist();
    if (state.phase === "done" && recorded !== state.roundId) {
      recorded = state.roundId;
      onFinished(roundRecord(state));
    }
    onChange();
    publish();
  }

  const relay = connect({
    subscribe: room.topic + "/up",
    onStatus: (n) => {
      relays = n;
      onChange();
      if (n) publish();
    },
    onMessage: async (bytes) => {
      const msg = await unseal(room, bytes);
      if (!msg || msg.id === identity.id || closed) return;
      const { id, body } = msg;
      if (body.t === "hello") {
        const known = state.members[id];
        const wasOnline = Date.now() - (lastSeen[id] ?? 0) < OFFLINE_AFTER;
        if (!known && applyAction(state, id, { type: "join", name: body.name })) return publish();
        lastSeen[id] = Date.now();
        if (!known) changed();
        else {
          if (!wasOnline) onChange();
          // A new page has no state yet and should not wait for the next beat.
          if (body.fresh || !wasOnline) publish();
        }
      } else if (body.t === "act" && Number.isSafeInteger(body.n)) {
        if (!state.members[id]) return;
        lastSeen[id] = Date.now();
        if (body.n > (acks[id]?.n ?? 0)) {
          const error = body.a?.type === "join" ? "That action is not valid." : applyAction(state, id, body.a);
          acks[id] = { n: body.n, error };
          changed();
        } else publish();
      } else if (body.t === "bye" && state.members[id]) {
        lastSeen[id] = 0;
        if (state.phase === "lobby" || !isPlaying(state, id)) dropMember(state, id);
        changed();
      }
    },
  });

  const stopTicker = startTicker(() => {
    const now = Date.now();
    for (const id of Object.keys(state.members)) {
      const gone = id !== identity.id && now - (lastSeen[id] ?? 0) > DROP_AFTER;
      if (gone && !(state.phase !== "lobby" && isPlaying(state, id))) {
        dropMember(state, id);
        delete acks[id];
        persist();
      }
    }
    onChange();
    publish();
  }, BEAT);

  persist();
  return {
    code,
    me: identity.id,
    isHost: true,
    view: () => ({ state, online: online(), connected: relays > 0, hostOnline: true }),
    async act(action) {
      const error = applyAction(state, identity.id, action);
      if (!error) changed();
      return error;
    },
    close() {
      closed = true;
      clearTimeout(sending);
      stopTicker();
      relay.close();
    },
  };
}

export async function joinLobby({ identity, name, code, connect, onChange }) {
  const room = await openRoom(code);
  let latest = null;
  let lastHeard = 0;
  let relays = 0;
  let counter = 0;
  let closed = false;
  const waiting = new Map();

  const removed = () => Boolean(latest && Object.hasOwn(latest.state.removed, identity.id));
  const send = async (body) => relay.send(room.topic + "/up", await seal(room, identity, body));
  const hello = () => {
    if (!closed && !removed()) send({ t: "hello", name, fresh: !latest || !latest.state.members[identity.id] });
  };

  const relay = connect({
    subscribe: room.topic + "/down",
    onStatus: (n) => {
      relays = n;
      onChange();
      if (n) hello();
    },
    onMessage: async (bytes) => {
      const msg = await unseal(room, bytes);
      if (!msg || msg.body.t !== "state" || closed) return;
      if ((await codeFor(msg.pub, msg.body.salt)) !== code) return;
      if (latest && msg.body.rev <= latest.rev) return;
      latest = msg.body;
      lastHeard = Date.now();
      const ack = latest.acks[identity.id];
      if (ack) {
        counter = Math.max(counter, ack.n);
        for (const [n, resolve] of waiting) {
          if (n <= ack.n) {
            waiting.delete(n);
            resolve(n === ack.n ? ack.error : null);
          }
        }
      }
      onChange();
    },
  });

  const stopTicker = startTicker(() => {
    hello();
    onChange();
  }, BEAT);

  return {
    code,
    me: identity.id,
    isHost: false,
    view: () => ({
      state: latest?.state ?? null,
      online: latest?.online ?? [],
      connected: relays > 0,
      hostOnline: Date.now() - lastHeard < OFFLINE_AFTER,
      removed: removed(),
    }),
    act(action) {
      const n = (counter = Math.max(counter + 1, Date.now()));
      return new Promise((resolve) => {
        waiting.set(n, resolve);
        let tries = 0;
        const attempt = () => {
          if (closed || !waiting.has(n)) return;
          if (tries++ === TRIES) {
            waiting.delete(n);
            return resolve("The host did not answer. Try again.");
          }
          send({ t: "act", n, a: action });
          setTimeout(attempt, RETRY);
        };
        attempt();
      });
    },
    async close() {
      closed = true;
      stopTicker();
      await send({ t: "bye" });
      setTimeout(() => relay.close(), 300);
    },
  };
}
