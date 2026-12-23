// Free public brokers. Every message goes to both, so a lobby keeps working while either one is up.
export const BROKERS = [
  "wss://broker.emqx.io:8084/mqtt",
  "wss://broker.hivemq.com:8884/mqtt",
];

const MAX_MESSAGE = 64 * 1024;

export function connectRelay({ subscribe, onMessage, onStatus }) {
  const seen = new Set();
  const clients = BROKERS.map((url) => {
    const client = globalThis.mqtt.connect(url, {
      clientId: "dow4bans-" + crypto.randomUUID().slice(0, 13),
      reconnectPeriod: 4000,
      connectTimeout: 10000,
      queueQoSZero: false,
    });
    client.on("connect", () => {
      client.subscribe(subscribe, { qos: 0 }, () => onStatus(connected()));
    });
    client.on("close", () => onStatus(connected()));
    client.on("error", () => {});
    client.on("message", (topic, payload) => {
      if (payload.length < 29 || payload.length > MAX_MESSAGE) return;
      const bytes = new Uint8Array(payload);
      const key = String(bytes.slice(0, 12));
      if (seen.has(key)) return;
      seen.add(key);
      if (seen.size > 1000) seen.delete(seen.values().next().value);
      onMessage(bytes);
    });
    return client;
  });
  const connected = () => clients.filter((c) => c.connected).length;
  return {
    send(topic, bytes) {
      for (const c of clients) if (c.connected) c.publish(topic, bytes, { qos: 0 });
    },
    close() {
      for (const c of clients) c.end();
    },
  };
}
