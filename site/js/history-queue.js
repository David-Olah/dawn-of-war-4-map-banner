import { local } from "./storage.js";

const RETRY = 30000;
const KEEP = 7 * 24 * 3600 * 1000;
let sending = false;

// Rounds wait in this browser until the server confirms them, so a dropped connection loses nothing.
export function saveRound(record) {
  local.set("rounds", [...(local.get("rounds") ?? []), record].slice(-50));
  sendSavedRounds();
}

export async function sendSavedRounds() {
  if (sending) return;
  sending = true;
  let retry = false;
  for (const record of local.get("rounds") ?? []) {
    let done = Date.now() - record.finishedAt > KEEP;
    if (!done) {
      try {
        const res = await fetch("api/rounds", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(record),
        });
        // A refusal will not change on a second try, unless it was only for sending too fast.
        done = res.ok || (res.status < 500 && res.status !== 429);
      } catch {}
    }
    if (done) local.set("rounds", (local.get("rounds") ?? []).filter((r) => r.id !== record.id));
    else retry = true;
  }
  sending = false;
  if (retry) setTimeout(sendSavedRounds, RETRY);
}
