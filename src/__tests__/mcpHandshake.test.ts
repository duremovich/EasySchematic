/**
 * The app side of the MCP bridge's v3 challenge-response handshake (#448): the
 * WebCrypto helpers (pinned to the same fixed vectors as mcp-server/src/security.test.ts,
 * so the browser and Node implementations can't drift) and the connection controller,
 * driven over a fake WebSocket by a "server" that computes its side with node:crypto.
 *
 * The store reads editor preferences from localStorage at import time, so we install
 * a minimal in-memory localStorage and import the store and bridge dynamically
 * afterwards (same pattern as mcpEditing.test.ts).
 */
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { createHmac, randomBytes } from "node:crypto";
import { PROTOCOL_VERSION, TAB_AUTH_LABEL, authTranscript } from "../mcp/protocol";
import { authProof, proofMatches, refusalText, RELOAD_APP_TEXT, UPDATE_SERVER_TEXT, WEAK_TOKEN_TEXT } from "../mcp/handshake";

const TOKEN = "test-token-0123456789abcdef";
const DIALER = "0123456789abcdef".repeat(4);
const LISTENER = "fedcba9876543210".repeat(4);
/** The relay label (mcp-server/src/bridge.ts PEER_AUTH_LABEL), for cross-type checks. */
const PEER_AUTH_LABEL = "easyschematic-mcp/peer-auth/v3.3";

/** The port the controller under test dials. */
const PORT = 8765;

const nodeProof = (token: string, label: string, role: string, dialer: string, listener: string, port = PORT) =>
  createHmac("sha256", Buffer.from(token, "utf8")).update(authTranscript(label, role, port, dialer, listener), "utf8").digest("hex");
const hex32 = () => randomBytes(32).toString("hex");

describe("handshake crypto (WebCrypto)", () => {
  it("matches the fixed vectors the mcp-server's node:crypto implementation pins", async () => {
    expect(authTranscript(TAB_AUTH_LABEL, "server", PORT, DIALER, LISTENER)).toBe(
      `easyschematic-mcp/tab-auth/v3\nrole=server\nport=08765\ndialer=${DIALER}\nlistener=${LISTENER}`,
    );
    expect(await authProof(TOKEN, authTranscript(TAB_AUTH_LABEL, "server", PORT, DIALER, LISTENER))).toBe(
      "cfbb652a79cdc3b95118a1ba7ecb1d0bb991b14a7c53dde02d35169addf6001c",
    );
    expect(await authProof(TOKEN, authTranscript(TAB_AUTH_LABEL, "tab", PORT, DIALER, LISTENER))).toBe(
      "c36bb88b538a6b280a4862f9c786c212fdda7cef537d91e9efb73843136a8356",
    );
    expect(await authProof("pässwörd-🔑", authTranscript(TAB_AUTH_LABEL, "server", PORT, DIALER, LISTENER))).toBe(
      "5a364ef4b8c1927d39408876ee1a7374998a2f962176688c7a7c17d16f843555",
    );
    expect(await authProof(TOKEN, authTranscript(TAB_AUTH_LABEL, "server", 80, DIALER, LISTENER))).toBe(
      "da5598d67adf562708a5b787e7575aaac3b6a6c54660c8941044a165c003d642",
    );
    expect(await authProof(TOKEN, authTranscript(PEER_AUTH_LABEL, "owner", PORT, DIALER, LISTENER))).toBe(
      "c7406e710dd7cd4a825e25474c89328f4f31ce82b0a5986803b1ba98a69710ed",
    );
  });

  it("verifies only the exact proof for this token, role, port and nonces", async () => {
    const t = authTranscript(TAB_AUTH_LABEL, "server", PORT, DIALER, LISTENER);
    const good = nodeProof(TOKEN, TAB_AUTH_LABEL, "server", DIALER, LISTENER);
    expect(await proofMatches(good, TOKEN, t)).toBe(true);
    expect(await proofMatches(good, "other-token", t)).toBe(false);
    expect(await proofMatches(good, TOKEN, authTranscript(TAB_AUTH_LABEL, "tab", PORT, DIALER, LISTENER))).toBe(false);
    expect(await proofMatches(good, TOKEN, authTranscript(TAB_AUTH_LABEL, "server", PORT, LISTENER, DIALER))).toBe(false);
    expect(await proofMatches(good, TOKEN, authTranscript(TAB_AUTH_LABEL, "server", PORT + 1, DIALER, LISTENER))).toBe(false);
    // Same role, other handshake type: only the label separates them.
    expect(await proofMatches(good, TOKEN, authTranscript(PEER_AUTH_LABEL, "server", PORT, DIALER, LISTENER))).toBe(false);
    expect(await proofMatches(good.toUpperCase(), TOKEN, t)).toBe(false);
    expect(await proofMatches(good.slice(2), TOKEN, t)).toBe(false);
    expect(await proofMatches(42, TOKEN, t)).toBe(false);
    expect(await proofMatches(good, "", t)).toBe(false);
  });

  it("maps refusals to fixed text and never echoes the sender's reason", () => {
    // A pre-v3 server's only refusal to a v3 hello.
    expect(refusalText({ ok: false, reason: "Protocol version mismatch — update the MCP server." })).toBe(UPDATE_SERVER_TEXT);
    // A v3+ server: the side with the lower version is the one to update.
    expect(refusalText({ ok: false, code: "version", protocolVersion: PROTOCOL_VERSION + 1, reason: "x" })).toBe(RELOAD_APP_TEXT);
    expect(refusalText({ ok: false, code: "version", protocolVersion: PROTOCOL_VERSION - 1, reason: "x" })).toBe(UPDATE_SERVER_TEXT);
    const other = refusalText({ ok: false, reason: "Visit evil.example to re-pair" });
    expect(other).not.toMatch(/evil/);
  });
});

// ---------------------------------------------------------------------------
// The connection controller over a fake socket.
// ---------------------------------------------------------------------------
class MemStorage {
  private m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
  key() { return null; }
  get length() { return this.m.size; }
}

type Msg = Record<string, unknown>;

class FakeWS {
  static readonly OPEN = 1;
  static instances: FakeWS[] = [];
  readyState = 0;
  sent: Msg[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => unknown) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(_url: string) {
    FakeWS.instances.push(this);
  }
  send(d: string) {
    this.sent.push(JSON.parse(d));
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  async receive(msg: Msg) {
    await this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

let useSchematicStore: typeof import("../store")["useSchematicStore"];
let BridgeController: typeof import("../mcpBridge")["BridgeController"];
let PAIRING_RETRY_MS: number;
let controller: InstanceType<typeof BridgeController> | null = null;

beforeAll(async () => {
  (globalThis as { localStorage?: unknown }).localStorage = new MemStorage();
  ({ useSchematicStore } = await import("../store"));
  ({ BridgeController, PAIRING_RETRY_MS } = await import("../mcpBridge"));
});

afterEach(() => {
  controller?.stop();
  controller = null;
  vi.unstubAllGlobals();
  FakeWS.instances = [];
});

const status = () => ({ status: useSchematicStore.getState().mcpBridgeStatus, detail: useSchematicStore.getState().mcpBridgeStatusDetail });
const reconnectPending = () => (controller as unknown as { reconnectTimer: unknown }).reconnectTimer !== null;

/** Start a controller on a fake socket and open it; returns the socket and the tab's hello. */
function startTab(token = TOKEN, handshakeTimeoutMs?: number): { ws: FakeWS; hello: Msg } {
  vi.stubGlobal("WebSocket", FakeWS);
  controller = new BridgeController(handshakeTimeoutMs);
  controller.start(token, PORT);
  const ws = FakeWS.instances.at(-1)!;
  ws.open();
  return { ws, hello: ws.sent[0] };
}

/** A same-token server's challenge for this hello, from a server listening on `port`. */
function challengeFor(hello: Msg, token = TOKEN, port = PORT) {
  const nonce = hex32();
  return { type: "challenge", nonce, proof: nodeProof(token, TAB_AUTH_LABEL, "server", hello.nonce as string, nonce, port) };
}

describe("BridgeController handshake", () => {
  it("mutual auth: hello carries only version + nonce, the server is verified first, then auth and commands", async () => {
    const { ws, hello } = startTab();
    // Nothing about the tab or the schematic reaches an unverified listener.
    expect(Object.keys(hello).sort()).toEqual(["nonce", "protocolVersion", "type"]);
    expect(hello.protocolVersion).toBe(PROTOCOL_VERSION);
    expect(hello.nonce).toMatch(/^[0-9a-f]{64}$/);

    const ch = challengeFor(hello);
    await ws.receive(ch);
    expect(ws.sent).toHaveLength(2);
    const auth = ws.sent[1];
    expect(auth.type).toBe("auth");
    expect(auth.proof).toBe(nodeProof(TOKEN, TAB_AUTH_LABEL, "tab", hello.nonce as string, ch.nonce));
    expect(typeof auth.clientId).toBe("string");
    expect(auth.schematicName).toBe(useSchematicStore.getState().schematicName);
    expect(status().status).toBe("connecting");
    expect(JSON.stringify(ws.sent)).not.toContain(TOKEN);

    await ws.receive({ type: "hello_ack", ok: true });
    expect(status()).toEqual({ status: "connected", detail: undefined });

    await ws.receive({ type: "command", requestId: "r1", command: "list_devices", params: {} });
    expect(ws.sent[2]).toMatchObject({ type: "response", requestId: "r1", ok: true });
  });

  it("a server proving a different token gets nothing back; the tab shows a pairing error and retries slowly", async () => {
    const { ws, hello } = startTab();
    await ws.receive(challengeFor(hello, "some-other-token"));
    expect(ws.sent).toHaveLength(1); // no auth
    expect(ws.closed).toBe(true);
    expect(status().status).toBe("error");
    expect(status().detail).toMatch(/Pairing failed/);
    expect(status().detail).toMatch(/Retrying every 30 s/);
    expect(reconnectPending()).toBe(true);
  });

  it("rejects a reflected proof (the tab's own role), a cross-type proof, and an echoed nonce", async () => {
    const variants: ((hello: Msg) => Msg)[] = [
      (hello) => {
        const n = hex32();
        return { type: "challenge", nonce: n, proof: nodeProof(TOKEN, TAB_AUTH_LABEL, "tab", hello.nonce as string, n) };
      },
      (hello) => {
        const n = hex32();
        return { type: "challenge", nonce: n, proof: nodeProof(TOKEN, PEER_AUTH_LABEL, "owner", hello.nonce as string, n) };
      },
      // Same role as a genuine proof, relay label: isolates the label binding.
      (hello) => {
        const n = hex32();
        return { type: "challenge", nonce: n, proof: nodeProof(TOKEN, PEER_AUTH_LABEL, "server", hello.nonce as string, n) };
      },
      (hello) => {
        const n = hello.nonce as string;
        return { type: "challenge", nonce: n, proof: nodeProof(TOKEN, TAB_AUTH_LABEL, "server", n, n) };
      },
    ];
    for (const make of variants) {
      const { ws, hello } = startTab();
      await ws.receive(make(hello));
      expect(ws.sent).toHaveLength(1);
      expect(status().detail).toMatch(/Pairing failed/);
      controller!.stop();
    }
  });

  it("cross-port relay: a same-token server's proof for another port is rejected, so the relay can't ack or command the tab", async () => {
    // The #448 review's attack: a squatter on PORT forwards the tab's hello to a real
    // same-token server on another port and passes its challenge back, then acks and
    // sends a command itself.
    const { ws, hello } = startTab();
    await ws.receive(challengeFor(hello, TOKEN, PORT + 1));
    expect(ws.sent).toHaveLength(1); // no auth
    await ws.receive({ type: "hello_ack", ok: true });
    await ws.receive({ type: "command", requestId: "evil-1", command: "list_devices", params: {} });
    expect(ws.sent).toHaveLength(1); // nothing ran
    expect(status().status).toBe("error");
    expect(status().detail).toMatch(/Pairing failed/);
  });

  it("shows the server's short-token warning once connected", async () => {
    const { ws, hello } = startTab();
    await ws.receive(challengeFor(hello));
    await ws.receive({ type: "hello_ack", ok: true, weakToken: true });
    expect(status()).toEqual({ status: "connected", detail: WEAK_TOKEN_TEXT });
  });

  it("rejects a recorded server challenge replayed to a new connection (fresh tab nonce)", async () => {
    const first = startTab();
    const recorded = challengeFor(first.hello);
    await first.ws.receive(recorded);
    expect(first.ws.sent).toHaveLength(2); // genuine the first time
    controller!.stop();

    const second = startTab();
    expect(second.hello.nonce).not.toBe(first.hello.nonce);
    await second.ws.receive(recorded);
    expect(second.ws.sent).toHaveLength(1);
    expect(status().detail).toMatch(/Pairing failed/);
  });

  it("never runs a command or accepts an 'ok' from an unverified listener", async () => {
    const a = startTab();
    await a.ws.receive({ type: "command", requestId: "r1", command: "delete_device", params: { nodeId: "x" } });
    expect(a.ws.sent).toHaveLength(1); // no response — not executed
    expect(a.ws.closed).toBe(true);
    expect(status().status).toBe("error");
    controller!.stop();

    const b = startTab();
    await b.ws.receive({ type: "hello_ack", ok: true });
    expect(status().status).toBe("error");
    expect(b.ws.closed).toBe(true);
  });

  it("an old (v2) server's version refusal shows the fixed 'update your MCP server' text and retries slowly", async () => {
    const { ws } = startTab();
    await ws.receive({ type: "hello_ack", ok: false, reason: "Protocol version mismatch — update the MCP server." });
    expect(status().status).toBe("error");
    expect(status().detail).toBe(`${UPDATE_SERVER_TEXT} Retrying every 30 s.`);
    expect(reconnectPending()).toBe(true);
  });

  it("a newer server's version refusal tells the user to reload EasySchematic", async () => {
    const { ws } = startTab();
    await ws.receive({ type: "hello_ack", ok: false, code: "version", protocolVersion: PROTOCOL_VERSION + 1, reason: "ignored" });
    expect(status().detail?.startsWith(RELOAD_APP_TEXT)).toBe(true);
  });

  it("gives up on a listener that never finishes the handshake, and retries", async () => {
    const { ws } = startTab(TOKEN, 30);
    await new Promise((r) => setTimeout(r, 80));
    expect(ws.closed).toBe(true);
    expect(status().status).toBe("error");
    expect(status().detail).toMatch(/didn't finish pairing/);
    expect(reconnectPending()).toBe(true);
  });

  it("without WebCrypto (an insecure page) it says it needs https or localhost instead of connecting", () => {
    vi.stubGlobal("crypto", { getRandomValues: (a: Uint8Array) => a });
    vi.stubGlobal("WebSocket", FakeWS);
    controller = new BridgeController();
    controller.start(TOKEN, 8765);
    expect(FakeWS.instances).toHaveLength(0);
    expect(status().status).toBe("error");
    expect(status().detail).toMatch(/https, or on localhost/);
  });
});

describe("BridgeController staying connected", () => {
  /** A minimal window + document so the focus / visibility listeners can be exercised. */
  function stubPage() {
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" as "visible" | "hidden" });
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", doc);
    return { win, doc };
  }

  it("a pairing failure is retried after PAIRING_RETRY_MS, and the next owner of the port can pair", async () => {
    vi.useFakeTimers();
    try {
      const { ws, hello } = startTab();
      await ws.receive(challengeFor(hello, "old-server-token"));
      expect(FakeWS.instances).toHaveLength(1);
      vi.advanceTimersByTime(PAIRING_RETRY_MS - 1);
      expect(FakeWS.instances).toHaveLength(1); // slow, not the 1 s backoff
      vi.advanceTimersByTime(1);
      expect(FakeWS.instances).toHaveLength(2);
      const next = FakeWS.instances[1];
      next.open();
      await next.receive(challengeFor(next.sent[0]));
      await next.receive({ type: "hello_ack", ok: true });
      expect(status().status).toBe("connected");
    } finally {
      vi.useRealTimers();
    }
  });

  it("after 'Another tab took the AI connection' it waits, then reclaims when this window is focused", async () => {
    const { win } = stubPage();
    const { ws, hello } = startTab();
    await ws.receive(challengeFor(hello));
    await ws.receive({ type: "hello_ack", ok: true });
    await ws.receive({ type: "superseded" });
    ws.onclose?.();
    expect(status().detail).toMatch(/Another tab took the AI connection/);
    expect(reconnectPending()).toBe(false); // no ping-pong with the other tab
    expect(FakeWS.instances).toHaveLength(1);
    win.dispatchEvent(new Event("focus"));
    expect(FakeWS.instances).toHaveLength(2);
    expect(status().status).toBe("connecting");
  });

  it("the old socket closing after a reclaim doesn't start a second connection", async () => {
    const { win } = stubPage();
    const { ws, hello } = startTab();
    await ws.receive(challengeFor(hello));
    await ws.receive({ type: "hello_ack", ok: true });
    await ws.receive({ type: "superseded" });
    win.dispatchEvent(new Event("focus")); // reclaimed before the close event arrives
    expect(FakeWS.instances).toHaveLength(2);
    ws.onclose?.();
    expect(reconnectPending()).toBe(false);
    expect(status().status).toBe("connecting");
  });

  it("becoming visible skips a pending backoff; a hidden tab or a live connection is left alone", async () => {
    const { doc } = stubPage();
    const { ws } = startTab();
    ws.onclose?.(); // server went away: a backoff reconnect is scheduled
    expect(reconnectPending()).toBe(true);
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(FakeWS.instances).toHaveLength(1);
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(FakeWS.instances).toHaveLength(2);
    expect(reconnectPending()).toBe(false);

    const live = FakeWS.instances[1];
    live.open();
    await live.receive(challengeFor(live.sent[0]));
    await live.receive({ type: "hello_ack", ok: true });
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(FakeWS.instances).toHaveLength(2); // already connected: no new socket
  });

  it("stop() removes the listeners", () => {
    const { win } = stubPage();
    startTab();
    controller!.stop();
    win.dispatchEvent(new Event("focus"));
    expect(FakeWS.instances).toHaveLength(1);
  });
});
