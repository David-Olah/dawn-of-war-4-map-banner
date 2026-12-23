import test from "node:test";
import assert from "node:assert/strict";
import { hostLobby, joinLobby } from "../site/js/session.js";
import { createIdentity, openRoom, parseCode, formatCode, seal, unseal } from "../site/js/secure.js";
import { currentTurn, mapsLeft } from "../site/js/lobby.js";

function bus() {
  const subs = new Set();
  const net = { log: [], drop: () => false };
  net.connect = ({ subscribe, onMessage, onStatus }) => {
    const sub = { subscribe, onMessage };
    subs.add(sub);
    setTimeout(() => onStatus(1));
    return {
      send(topic, bytes) {
        net.log.push([topic, bytes]);
        if (net.drop()) return;
        for (const s of subs) if (s.subscribe === topic) setTimeout(() => s.onMessage(bytes));
      },
      close: () => subs.delete(sub),
    };
  };
  net.inject = (topic, bytes) => {
    for (const s of subs) if (s.subscribe === topic) s.onMessage(bytes);
  };
  return net;
}
const until = async (check, ms = 9000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) assert.fail("timed out waiting for " + check);
    await new Promise((r) => setTimeout(r, 10));
  }
};
async function setup(names) {
  const net = bus();
  const box = {};
  const hostId = await createIdentity();
  const host = await hostLobby({ identity: hostId, name: "Host", connect: net.connect, save: (d) => (box.saved = structuredClone(d)), onChange() {} });
  const guests = [];
  for (const name of names) {
    guests.push(await joinLobby({ identity: await createIdentity(), name, code: host.code, connect: net.connect, onChange() {} }));
  }
  await until(() => guests.every((g) => g.view().state?.members[g.me]));
  return { net, box, host, hostId, guests, end: () => [host, ...guests].forEach((s) => s.close()) };
}

test("a full best of 3 runs over the relay and every page agrees", async () => {
  const { host, guests: [ann, obs], end } = await setup(["Ann", "Watcher"]);
  assert.equal(await ann.act({ type: "sit", seat: 3 }), null);
  assert.match(await obs.act({ type: "sit", seat: 3 }), /already/);
  assert.match(await ann.act({ type: "start" }), /host/);
  assert.equal(await host.act({ type: "start" }), null);
  await until(() => ann.view().state.phase === "banning");
  for (let i = 0; i < 9; i++) {
    const s = host.view().state;
    const who = currentTurn(s).id === host.me ? host : ann;
    assert.equal(await who.act({ type: "ban", map: mapsLeft(s)[0], turn: i }), null);
    await until(() => ann.view().state.bans.length === i + 1);
  }
  await until(() => obs.view().state.phase === "done");
  assert.deepEqual(obs.view().state.bans, host.view().state.bans);
  assert.equal(mapsLeft(obs.view().state).length, 3);
  end();
});

test("actions survive lost messages and are applied once", async () => {
  const { net, host, guests: [ann], end } = await setup(["Ann"]);
  let n = 0;
  net.drop = () => n++ < 2;
  assert.equal(await ann.act({ type: "sit", seat: 3 }), null);
  assert.equal(host.view().state.seats[3], ann.me);
  end();
});

test("the host can reload and the lobby carries on with the same code", async () => {
  const { net, box, host, hostId, guests: [ann], end } = await setup(["Ann"]);
  await ann.act({ type: "sit", seat: 3 });
  await host.act({ type: "start" });
  host.close();
  const again = await hostLobby({ identity: hostId, saved: box.saved, connect: net.connect, save() {}, onChange() {} });
  assert.equal(again.code, host.code);
  await until(() => ann.view().state.phase === "banning");
  if (currentTurn(again.view().state).id === again.me) await again.act({ type: "ban", map: "steel-edge", turn: 0 });
  else assert.equal(await ann.act({ type: "ban", map: "steel-edge", turn: 0 }), null);
  await until(() => ann.view().state.bans.length === 1);
  again.close();
  end();
});

test("a guest cannot pose as the host, and kicked guests are told", async () => {
  const { net, host, guests: [ann, bob], end } = await setup(["Ann", "Bob"]);
  const room = await openRoom(host.code);
  const fake = structuredClone(host.view().state);
  fake.phase = "done";
  net.inject(room.topic + "/down", await seal(room, await createIdentity(), { t: "state", salt: "x", rev: Date.now() * 2, state: fake, acks: {}, online: [] }));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(ann.view().state.phase, "lobby");
  await host.act({ type: "kick", id: bob.me });
  await until(() => bob.view().removed);
  await host.act({ type: "allow", id: bob.me });
  await until(() => bob.view().state.members[bob.me]);
  end();
});

test("messages are unreadable without the code and tampering is rejected", async () => {
  const { net, host, end } = await setup([]);
  await until(() => net.log.length);
  const [topic, bytes] = net.log[0];
  assert.ok(!topic.includes(host.code));
  assert.ok(!Buffer.from(bytes).toString("latin1").includes("members"));
  assert.equal(await unseal(await openRoom("AAAAAAAAAA"), bytes), null);
  const bad = bytes.slice();
  bad[40] ^= 1;
  assert.equal(await unseal(await openRoom(host.code), bad), null);
  end();
});

test("codes are accepted with dashes, lower case, or as a full link", () => {
  assert.equal(parseCode("abcde-fghjk"), "ABCDEFGHJK");
  assert.equal(parseCode("https://x.test/#ABCDE-FGHJK"), "ABCDEFGHJK");
  assert.equal(parseCode("ABC"), null);
  assert.equal(formatCode("ABCDEFGHJK"), "ABCDE-FGHJK");
});
