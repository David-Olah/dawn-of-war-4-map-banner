import { createIdentity, loadIdentity } from "./secure.js";

const PREFIX = "dow4bans:";
const WEEK = 7 * 24 * 3600 * 1000;

const wrap = (area) => ({
  get(key) {
    try {
      return JSON.parse(area().getItem(PREFIX + key));
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      area().setItem(PREFIX + key, JSON.stringify(value));
    } catch {
      // Private windows can refuse storage. The lobby still works until the page closes.
    }
  },
  remove(key) {
    try {
      area().removeItem(PREFIX + key);
    } catch {}
  },
});
export const local = wrap(() => localStorage);
export const tab = wrap(() => sessionStorage);

// Holds the lock for as long as the page is open.
function claim(slot) {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise((resolve) => {
    navigator.locks
      .request(PREFIX + "slot" + slot, { ifAvailable: true }, (lock) => {
        resolve(Boolean(lock));
        return lock ? new Promise(() => {}) : undefined;
      })
      .catch(() => resolve(true));
  });
}

let mine = null;

// Closing and reopening the page keeps your place in the lobby. A second tab gets its own identity,
// so two people can share one browser.
export async function getIdentity(preferred) {
  if (mine) return mine;
  const hinted = [preferred, tab.get("slot")].filter(Number.isInteger);
  for (const slot of [...new Set([...hinted, ...Array(20).keys()])]) {
    if (!(await claim(slot))) continue;
    tab.set("slot", slot);
    const saved = local.get("identity" + slot);
    if (saved) {
      try {
        mine = { ...(await loadIdentity(saved)), slot };
        return mine;
      } catch {}
    }
    const identity = await createIdentity();
    local.set("identity" + slot, identity.jwk);
    mine = { ...identity, slot };
    return mine;
  }
  throw new Error("Too many tabs are open.");
}

export const savedLobby = (code) => local.get("lobby:" + code);
export const saveLobby = (record) => local.set("lobby:" + record.code, record);
export const forgetLobby = (code) => local.remove("lobby:" + code);

export function dropOldLobbies() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(PREFIX + "lobby:")) continue;
      const short = key.slice(PREFIX.length);
      if (Date.now() - (local.get(short)?.at ?? 0) > WEEK) local.remove(short);
    }
  } catch {}
}
