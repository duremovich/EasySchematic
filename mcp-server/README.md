# EasySchematic MCP server (Beta)

A small local program that lets an AI assistant (Claude) **read and edit a schematic
live** in your running EasySchematic editor. It speaks [MCP](https://modelcontextprotocol.io)
to the assistant over stdio, and connects to the editor over a localhost WebSocket.

> Beta — supported actions: read the schematic, search the device library, add and
> delete devices, set safe device properties, connect and disconnect devices (refusals
> say why; exclusive-port conflicts come back as `warnings`), set cable IDs, labels and
> lengths on connections, turn connections into stub tags, set the cable ID format and
> renumber every cable, take a screenshot of the drawing, move a device, group devices into rooms, add/edit/delete text notes, fit expansion cards
> into modular-chassis slots, and build rack elevations (create racks, mount devices).
> Adding devices, making connections, installing cards and mounting devices in racks
> each have a batch version for doing many at once.

## How it fits together

```
Claude (MCP client)  ──stdio──▶  easyschematic-mcp  ──ws://127.0.0.1──▶  EasySchematic tab
```

The server never listens on the public network — the WebSocket binds to
`127.0.0.1` only — and a tab must come from an allowed Origin and prove it holds
the **pairing token** before any command runs. The token itself never crosses the
socket: the two sides run a challenge-response (each sends a random nonce and
answers with an HMAC-SHA-256 keyed by the token), and the server proves itself
first. A program that grabbed the port never receives the token or anything
derived from it (only the protocol version and a random nonce, nothing about the
tab or the schematic), and the tab runs no commands for it. The proofs also
cover the port number, so a real server on a different port can't be used to
vouch for whatever sits on this one.

## Build

This package is self-contained (it is **not** built by the main app's
`npm run build` or by CI). Build it once:

```bash
cd mcp-server
npm install
npm run build        # also regenerates the shared protocol file from ../src/mcp
```

## Run

```bash
node mcp-server/dist/index.js
```

On startup it prints (to stderr) a **pairing token** and the port it is listening
on. If the port is already taken, it says so instead (see *More than one instance*). Configure with environment variables if needed:

| Variable | Default | Purpose |
|----------|---------|---------|
| `EASYSCHEMATIC_MCP_PORT` | `8765` | WebSocket port (must match the app's setting). |
| `EASYSCHEMATIC_MCP_TOKEN` | random | Fixed pairing token (otherwise a new one each run). Use a long random value; under 16 characters, the server logs a warning and the editor shows one under its status. |
| `EASYSCHEMATIC_MCP_ORIGINS` | — | Comma-separated addresses the editor may connect from, besides localhost. Set it to `https://easyschematic.live` to use the hosted editor, or to your own domain if you self-host. |

### More than one instance

Some clients (Claude desktop, for one) start the server twice, and several Claude
Code sessions each start their own. Only one process can hold the port. The first
one to start owns it and hosts the editor connection. Any later instance with the
**same pairing token** connects to the owner over localhost and relays its tool
calls through it, so tools work from every instance. If the owner exits, a relaying
instance takes the port over and prints its pairing token again. The editor
reconnects on its own. Every instance exits when its MCP client closes its stdin,
so it doesn't leave orphaned processes behind.

So that the instances share a token, set a fixed `EASYSCHEMATIC_MCP_TOKEN` when
your client may start more than one. If the port is held by something it can't
relay through (an instance with a different token, an older version of this
server, or an unrelated program), that instance's tool calls fail with an error
that says port N is held by another process and why. It does not report "no app
is connected". It keeps retrying in the background.

Relaying instances are accepted only from `127.0.0.1`, only without an Origin
header (browsers always send one, so a web page can't pose as an instance), and
only after the same kind of challenge-response proves both hold the same token
(the instance holding the port proves itself first). They can never bind as the
editor tab.

### Keep the server and the editor on the same version

The editor and the server speak a versioned bridge protocol, and a mismatched pair
refuses to connect with a message saying which side to update, instead of failing
silently. Protocol 3 (the challenge-response handshake) does not pair with
earlier versions in either direction:

- **Server older than the editor:** the editor shows *"Your EasySchematic MCP
  server is older than this editor"*. Pull the latest EasySchematic, run
  `npm run build` here, and restart your AI assistant. The editor tries again every
  30 seconds, or as soon as you click back into its window.
- **Server newer than the editor:** the editor shows *"Your EasySchematic MCP
  server is newer than this editor. Reload EasySchematic…"*. Reload the tab. If that doesn't help, the site
  hasn't been updated yet: use an MCP server from the same release as the site.
- **Two server instances from different versions:** the extra instance's tool
  calls fail with "from a different version — rebuild both".

The handshake needs WebCrypto, which browsers only offer on secure pages:
easyschematic.live, `http://localhost`, and `http://127.0.0.1` all qualify. A
self-hosted editor served over plain `http` from another address does not —
put it behind https (see the self-hosting docs).

## Connect the editor

1. Open EasySchematic and go to **Preferences → AI (Beta)**.
2. Paste the **pairing token** the server printed.
3. Make sure the **port** matches (default 8765).
4. Turn on **“Let Claude read & edit this schematic.”** The status should read *Connected*.

Only one tab is bound at a time — the most recent tab you enable claims the
connection; an earlier tab says another tab took it. Click in that window to take it back.

## Register with Claude Code

Add the server to your MCP config so Claude can attach to it, e.g.:

```bash
claude mcp add easyschematic --env EASYSCHEMATIC_MCP_ORIGINS=https://easyschematic.live -- node /absolute/path/to/EasySchematic/mcp-server/dist/index.js
```

`EASYSCHEMATIC_MCP_ORIGINS` is the address you open the editor at; without it only an
editor on localhost can connect.

If your client may start more than one instance (see *More than one instance*),
give them all the same token when you register:

```bash
claude mcp add easyschematic --env EASYSCHEMATIC_MCP_ORIGINS=https://easyschematic.live --env EASYSCHEMATIC_MCP_TOKEN=pick-a-long-random-string -- node /absolute/path/to/EasySchematic/mcp-server/dist/index.js
```

Keep the server name before the first `--env`: it takes several values, so a name after
it is read as another variable and the command fails.

Then ask Claude things like *“search for a 4K display, add it, and connect the
laptop's HDMI output to it.”*

## Windows: one-step install

`install/windows/Install-EasySchematicMcp.ps1` sets the server up on a Windows PC and
registers it with Claude Desktop and/or Claude Code. It needs only **Node.js 20+** (`winget install --id OpenJS.NodeJS.LTS -e`): no
Git, GitHub account or token. It downloads the latest release (the version easyschematic.live runs) as a zip from GitHub,
keeps only `mcp-server/` and `src/mcp/`, builds it under
`%LOCALAPPDATA%\EasySchematic\Mcp`, creates a pairing token once (reused on every
update, so the browser stays paired), checks the built server answers, and leaves the
token on the clipboard.

Download the script, then in PowerShell:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Install-EasySchematicMcp.ps1
```

Fully quit Claude (Claude Desktop: tray icon → **Quit**), reopen it, and pair the editor
as in *Connect the editor*. Run the same command again to update.

| Option | What it does |
|---|---|
| `-Origins 'https://schematics.example.com'` | Allow a self-hosted editor (default: `https://easyschematic.live`; localhost is always allowed) |
| `-Branch master` | Install a branch instead of the latest release. Use `master` with beta.easyschematic.live |
| `-RepoUrl` | Install from a fork |
| `-Source Git` | Sparse-clone with Git instead of downloading a zip |
| `-Client ClaudeDesktop` / `ClaudeCode` / `Both` / `None` | Which Claude to register with (default: whichever is installed) |
| `-Port 8766` | Another local port (set the same port in the editor) |
| `-Test` | Also run the server's unit tests |
| `-NewToken` | Make a new pairing token |
| `-StopOld` | Stop an older EasySchematic MCP server still holding the port (never another program) |
| `-Uninstall` | Remove the registrations and the installed files |

If the build fails during an update, the previous install is put back.

## Playbooks & instructions

The server also ships **companion guidance** so any paired client (Claude Desktop,
claude.ai, Claude Code) drives the schematic the right way without you spelling out
each step:

- **Server instructions** — a short always-on overview (call `get_schematic` first,
  `search_templates` before adding, prefer the batch tools, re-read `get_device`
  after structural changes, use AV terms with the user) that clients surface at
  connect time.
- **Prompts** — three named, step-by-step playbooks the user can pick from the
  client's prompt menu, each taking an optional plain-words argument:

  | Prompt | Argument | What it walks through |
  |--------|----------|------------------------|
  | `build-schematic` | `brief` | Lay out and wire a system: `get_schematic` → `search_templates` → `add_devices` → rooms → `connect_devices_batch`. |
  | `rack-elevation` | `rack` | Build and populate a rack: `list_racks` → `create_rack` → `place_device_in_rack_batch`. |
  | `modular-chassis` | `chassis` | Fit cards into a chassis: `get_device` → `list_slot_cards` → `install_card_batch`. |

The text lives in `src/prompts.ts`.

## Develop

```bash
npm run typecheck   # regenerate protocol + tsc --noEmit
npm test            # build + node --test (origin, handshake, multi-instance relay tests)
```

The wire protocol is defined once in `../src/mcp/protocol.ts` and copied here as
`src/protocol.generated.ts` by `scripts/sync-protocol.mjs` on every build, so the
two sides can never drift.
