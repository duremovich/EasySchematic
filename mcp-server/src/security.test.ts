import { test } from "node:test";
import assert from "node:assert/strict";
import { authProof, classifyHandshake, isLoopbackAddress, isOriginAllowed, newNonce, proofMatches } from "./security.js";
import { PEER_AUTH_LABEL } from "./bridge.js";
import { TAB_AUTH_LABEL, authTranscript } from "./protocol.generated.js";

// Fixed vectors shared with src/__tests__/mcpHandshake.test.ts (WebCrypto), so the
// browser and Node implementations can't drift apart.
const VEC_TOKEN = "test-token-0123456789abcdef";
const VEC_DIALER = "0123456789abcdef".repeat(4);
const VEC_LISTENER = "fedcba9876543210".repeat(4);
const VEC_PORT = 8765;

test("authProof: fixed vectors match the app's WebCrypto implementation", () => {
  assert.equal(
    authTranscript(TAB_AUTH_LABEL, "server", VEC_PORT, VEC_DIALER, VEC_LISTENER),
    `easyschematic-mcp/tab-auth/v3\nrole=server\nport=08765\ndialer=${VEC_DIALER}\nlistener=${VEC_LISTENER}`,
  );
  assert.equal(
    authProof(VEC_TOKEN, authTranscript(TAB_AUTH_LABEL, "server", VEC_PORT, VEC_DIALER, VEC_LISTENER)),
    "cfbb652a79cdc3b95118a1ba7ecb1d0bb991b14a7c53dde02d35169addf6001c",
  );
  assert.equal(
    authProof(VEC_TOKEN, authTranscript(TAB_AUTH_LABEL, "tab", VEC_PORT, VEC_DIALER, VEC_LISTENER)),
    "c36bb88b538a6b280a4862f9c786c212fdda7cef537d91e9efb73843136a8356",
  );
  // The key is the token's UTF-8 bytes.
  assert.equal(
    authProof("pässwörd-🔑", authTranscript(TAB_AUTH_LABEL, "server", VEC_PORT, VEC_DIALER, VEC_LISTENER)),
    "5a364ef4b8c1927d39408876ee1a7374998a2f962176688c7a7c17d16f843555",
  );
  // Port is zero-padded to five digits.
  assert.equal(
    authProof(VEC_TOKEN, authTranscript(TAB_AUTH_LABEL, "server", 80, VEC_DIALER, VEC_LISTENER)),
    "da5598d67adf562708a5b787e7575aaac3b6a6c54660c8941044a165c003d642",
  );
  assert.equal(PEER_AUTH_LABEL, "easyschematic-mcp/peer-auth/v3.3");
  assert.equal(
    authProof(VEC_TOKEN, authTranscript(PEER_AUTH_LABEL, "owner", VEC_PORT, VEC_DIALER, VEC_LISTENER)),
    "c7406e710dd7cd4a825e25474c89328f4f31ce82b0a5986803b1ba98a69710ed",
  );
});

test("authTranscript: refuses a port outside 1-65535", () => {
  for (const p of [0, -1, 65536, 8765.5, Number.NaN]) {
    assert.throws(() => authTranscript(TAB_AUTH_LABEL, "tab", p, VEC_DIALER, VEC_LISTENER), RangeError);
  }
});

test("proofMatches: only the exact proof for this token and transcript", () => {
  const t = authTranscript(TAB_AUTH_LABEL, "tab", VEC_PORT, VEC_DIALER, VEC_LISTENER);
  const good = authProof(VEC_TOKEN, t);
  assert.equal(proofMatches(good, VEC_TOKEN, t), true);
  assert.equal(proofMatches(good, "other-token", t), false);
  assert.equal(proofMatches(good, VEC_TOKEN, authTranscript(TAB_AUTH_LABEL, "server", VEC_PORT, VEC_DIALER, VEC_LISTENER)), false);
  assert.equal(proofMatches(good, VEC_TOKEN, authTranscript(TAB_AUTH_LABEL, "tab", VEC_PORT, VEC_LISTENER, VEC_DIALER)), false);
  assert.equal(proofMatches(good, VEC_TOKEN, authTranscript(TAB_AUTH_LABEL, "tab", VEC_PORT + 1, VEC_DIALER, VEC_LISTENER)), false);
  // Same role, other handshake type: the label alone separates them.
  assert.equal(proofMatches(good, VEC_TOKEN, authTranscript(PEER_AUTH_LABEL, "tab", VEC_PORT, VEC_DIALER, VEC_LISTENER)), false);
  assert.equal(proofMatches(good.toUpperCase(), VEC_TOKEN, t), false); // wire format is lowercase
  assert.equal(proofMatches(good.slice(2), VEC_TOKEN, t), false);
  assert.equal(proofMatches(undefined, VEC_TOKEN, t), false);
  assert.equal(proofMatches(good, "", t), false); // empty token never matches
});

test("newNonce: 32 random bytes as lowercase hex, never repeating", () => {
  const a = newNonce();
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, newNonce());
});

test("isOriginAllowed: localhost allowed by default", () => {
  assert.equal(isOriginAllowed("http://localhost:5173", []), true);
  assert.equal(isOriginAllowed("http://127.0.0.1:4173", []), true);
});

test("isOriginAllowed: foreign origin rejected unless explicitly allowed", () => {
  assert.equal(isOriginAllowed("https://evil.example.com", []), false);
  assert.equal(isOriginAllowed("https://app.mysite.com", ["https://app.mysite.com"]), true);
});

test("isOriginAllowed: missing or malformed origin rejected", () => {
  assert.equal(isOriginAllowed(undefined, []), false);
  assert.equal(isOriginAllowed("not-a-url", []), false);
});

test("isLoopbackAddress: only loopback forms", () => {
  assert.equal(isLoopbackAddress("127.0.0.1"), true);
  assert.equal(isLoopbackAddress("127.1.2.3"), true);
  assert.equal(isLoopbackAddress("::1"), true);
  assert.equal(isLoopbackAddress("::ffff:127.0.0.1"), true);
  assert.equal(isLoopbackAddress("192.168.1.10"), false);
  assert.equal(isLoopbackAddress("::ffff:10.0.0.1"), false);
  assert.equal(isLoopbackAddress(undefined), false);
  assert.equal(isLoopbackAddress(""), false);
});

test("classifyHandshake: browsers (always send Origin) can never take the peer path", () => {
  // Allowed Origin → tab path (token-checked hello), never peer.
  assert.equal(classifyHandshake("http://localhost:5173", "127.0.0.1", []), "tab");
  // Disallowed / empty / opaque Origin → rejected, never peer.
  assert.equal(classifyHandshake("https://evil.example.com", "127.0.0.1", []), "reject");
  assert.equal(classifyHandshake("", "127.0.0.1", []), "reject");
  assert.equal(classifyHandshake("null", "127.0.0.1", []), "reject");
  // No Origin → peer only from loopback.
  assert.equal(classifyHandshake(undefined, "127.0.0.1", []), "peer");
  assert.equal(classifyHandshake(undefined, "::ffff:127.0.0.1", []), "peer");
  assert.equal(classifyHandshake(undefined, "10.0.0.5", []), "reject");
  assert.equal(classifyHandshake(undefined, undefined, []), "reject");
});
