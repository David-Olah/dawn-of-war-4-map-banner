// Lobby messages cross public message brokers, so they are encrypted with a key made from the
// invite code and signed by the sender. The code itself is a fingerprint of the host's public key,
// which lets everyone check that lobby updates really come from the host.

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 10;
const EC = { name: "ECDSA", namedCurve: "P-256" };
const SIGN = { name: "ECDSA", hash: "SHA-256" };
const enc = new TextEncoder();
const dec = new TextDecoder();

export const toB64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
export const fromB64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const toHex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = (text) => crypto.subtle.digest("SHA-256", enc.encode(text));

export async function createIdentity() {
  const pair = await crypto.subtle.generateKey(EC, true, ["sign", "verify"]);
  return loadIdentity(await crypto.subtle.exportKey("jwk", pair.privateKey));
}

export async function loadIdentity(jwk) {
  const privateKey = await crypto.subtle.importKey("jwk", jwk, EC, false, ["sign"]);
  const { d, key_ops, ...rest } = jwk;
  const publicKey = await crypto.subtle.importKey("jwk", rest, EC, true, ["verify"]);
  const pub = toB64(await crypto.subtle.exportKey("raw", publicKey));
  return { jwk, privateKey, pub, id: await idFor(pub) };
}

const idFor = async (pub) => toHex(await sha256("id:" + pub)).slice(0, 20);

export const newSalt = () => toB64(crypto.getRandomValues(new Uint8Array(12)));

export async function codeFor(hostPub, salt) {
  const hash = new Uint8Array(await sha256(`lobby:${hostPub}:${salt}`));
  return Array.from(hash.slice(0, CODE_LENGTH), (b) => ALPHABET[b % 32]).join("");
}

export function parseCode(text) {
  const code = String(text ?? "").split("#").pop().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return code.length === CODE_LENGTH && [...code].every((c) => ALPHABET.includes(c)) ? code : null;
}

export const formatCode = (code) => `${code.slice(0, 5)}-${code.slice(5)}`;

export async function openRoom(code) {
  const base = await crypto.subtle.importKey("raw", enc.encode(code), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: enc.encode("dow4-map-bans"), iterations: 200000 },
    base,
    512,
  );
  const key = await crypto.subtle.importKey("raw", bits.slice(0, 32), "AES-GCM", false, ["encrypt", "decrypt"]);
  return { key, topic: "dow4bans/" + toHex(bits.slice(32, 48)) };
}

export async function seal(room, identity, body) {
  const text = JSON.stringify(body);
  const sig = toB64(await crypto.subtle.sign(SIGN, identity.privateKey, enc.encode(text)));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, room.key, enc.encode(JSON.stringify([identity.pub, sig, text])));
  const out = new Uint8Array(12 + data.byteLength);
  out.set(iv);
  out.set(new Uint8Array(data), 12);
  return out;
}

// Returns null for anything that does not decrypt or whose signature is wrong.
export async function unseal(room, bytes) {
  try {
    const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, room.key, bytes.slice(12));
    const [pub, sig, text] = JSON.parse(dec.decode(data));
    const key = await crypto.subtle.importKey("raw", fromB64(pub), EC, false, ["verify"]);
    if (!(await crypto.subtle.verify(SIGN, key, fromB64(sig), enc.encode(text)))) return null;
    return { pub, id: await idFor(pub), body: JSON.parse(text) };
  } catch {
    return null;
  }
}
