/**
 * Browser side of the MCP bridge's challenge-response handshake (#448): WebCrypto
 * HMAC-SHA-256 over the shared transcript in ./protocol. Must agree byte for byte
 * with mcp-server/src/security.ts (node:crypto) — both test suites pin the same
 * fixed vector.
 */
import { AUTH_HEX_RE, AUTH_NONCE_BYTES, PROTOCOL_VERSION, type HelloAck } from "./protocol";

/** crypto.subtle exists only in secure contexts (https, or http://localhost /
 *  127.0.0.1). A self-hosted editor on plain http at another address has none. */
export function hasWebCrypto(): boolean {
  return typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.subtle !== "undefined";
}

function toHex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** A fresh single-use handshake nonce (64 lowercase hex chars). */
export function newNonce(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(AUTH_NONCE_BYTES)));
}

function importKey(token: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(token), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

/** This side's proof of the pairing token over a transcript (hex). */
export async function authProof(token: string, transcript: string): Promise<string> {
  const key = await importKey(token, "sign");
  return toHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(transcript))));
}

/** Check the other side's proof. subtle.verify does the comparison, so it doesn't
 *  short-circuit on the first differing byte. Malformed input is simply false. */
export async function proofMatches(provided: unknown, token: string, transcript: string): Promise<boolean> {
  if (!token || typeof provided !== "string" || !AUTH_HEX_RE.test(provided)) return false;
  const key = await importKey(token, "verify");
  return crypto.subtle.verify("HMAC", key, fromHex(provided), new TextEncoder().encode(transcript));
}

export const WEAK_TOKEN_TEXT =
  "Connected, but the MCP server's pairing token is short. Set EASYSCHEMATIC_MCP_TOKEN to a long random value (16+ characters), or leave it unset for a random one.";
export const UPDATE_SERVER_TEXT =
  "Your EasySchematic MCP server is older than this editor. Update it: pull the latest EasySchematic, then run `npm run build` in mcp-server and restart your AI assistant. Then reload this tab (or turn “Let Claude read & edit this schematic” off and on again): it doesn't retry by itself.";
export const RELOAD_APP_TEXT =
  "Your EasySchematic MCP server is newer than this editor. Reload EasySchematic to update it. If that doesn't help, this site hasn't been updated yet: run an MCP server from the same release as the site.";

/**
 * Fixed text for a refusal that arrives before the server has proved itself. The
 * sender is unverified, so its `reason` is never shown — only mapped. Pre-v3 servers
 * send no code; their only pre-token refusal to a v3 hello is the version mismatch.
 */
export function refusalText(ack: Partial<HelloAck>): string {
  if (ack.code === "version" && typeof ack.protocolVersion === "number") {
    return ack.protocolVersion > PROTOCOL_VERSION ? RELOAD_APP_TEXT : UPDATE_SERVER_TEXT;
  }
  if (ack.code === undefined && typeof ack.reason === "string" && ack.reason.startsWith("Protocol version mismatch")) {
    return UPDATE_SERVER_TEXT;
  }
  return "The MCP server refused to pair. Copy the pairing token it printed into the field above again.";
}
