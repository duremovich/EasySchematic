import bundledCommunityTypes from "../../../src/communityTypes.fallback.json";
import {
  connectorTypesOf,
  deviceTypesOf,
  signalTypesOf,
  type CustomTypeRecord,
} from "../../../src/customTypes/model";
import { connectorLabel } from "../../../src/typeRegistry";

// The community types baked into this build by `npm run generate-fallback` (active only).
const COMMUNITY = (bundledCommunityTypes as CustomTypeRecord[]).filter((r) => r.status !== "retired");
const COMMUNITY_SIGNALS = signalTypesOf(COMMUNITY);
const COMMUNITY_CONNECTORS = connectorTypesOf(COMMUNITY);
const COMMUNITY_DEVICE_TYPES = deviceTypesOf(COMMUNITY);
const COMMUNITY_CONNECTOR_LABELS = new Map(COMMUNITY_CONNECTORS.map((r) => [r.id, r.label]));

function connectorName(id: string): string {
  return COMMUNITY_CONNECTOR_LABELS.get(id) ?? connectorLabel(id);
}

function connectorList(ids: readonly string[] | undefined): string {
  return ids?.length ? ids.map(connectorName).join(", ") : "—";
}

function CommunityTypes() {
  if (COMMUNITY.length === 0) {
    return <p>None yet. When moderators add community types, they are listed here.</p>;
  }
  return (
    <>
      {COMMUNITY_SIGNALS.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Signal Type</th>
              <th>Color</th>
              <th>Cable ID Prefix</th>
              <th>Default Connector</th>
              <th>Use Case</th>
            </tr>
          </thead>
          <tbody>
            {COMMUNITY_SIGNALS.map((r) => (
              <tr key={r.id}>
                <td><strong>{r.label}</strong></td>
                <td><span style={{ color: r.data.color }}>&#9679;</span> {r.data.color}</td>
                <td>{r.data.cablePrefix}</td>
                <td>{connectorName(r.data.defaultConnector)}</td>
                <td>{r.data.description || r.data.group}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {COMMUNITY_CONNECTORS.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Connector</th>
              <th>Cable Type</th>
              <th>Mates With</th>
              <th>Through an Adapter</th>
            </tr>
          </thead>
          <tbody>
            {COMMUNITY_CONNECTORS.map((r) => (
              <tr key={r.id}>
                <td>{r.label}</td>
                <td>{r.data.cable}</td>
                <td>{connectorList(r.data.matesWith)}</td>
                <td>{connectorList(r.data.adaptsTo)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {COMMUNITY_DEVICE_TYPES.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Device Type</th>
              <th>Category</th>
            </tr>
          </thead>
          <tbody>
            {COMMUNITY_DEVICE_TYPES.map((r) => (
              <tr key={r.id}>
                <td>{r.label}</td>
                <td>{r.data.category}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

export default function DevicesAndPortsPage() {
  return (
    <>
      <h1>Devices &amp; Ports</h1>

      <h2>Devices</h2>
      <p>
        Each device in EasySchematic is a box on the canvas with labeled{" "}
        <strong>ports</strong> on its left and right sides:
      </p>
      <ul>
        <li><strong>Input ports</strong> (left side) — receive signals from other devices</li>
        <li><strong>Output ports</strong> (right side) — send signals to other devices</li>
        <li>
          <strong>Bidirectional ports</strong> (both sides) — can act as either input or output, but only one
          direction at a time
        </li>
      </ul>
      <h3>Device width</h3>
      <p>
        Devices come in two widths. The <strong>standard width</strong> is 144 px. A device set to{" "}
        <strong>fit its labels</strong> widens just enough to show every port label in full, so long
        names like "Analog Out 12" aren't cut off — anywhere from 144 to 320 px, in 16 px steps so its
        ports stay on the grid. Every device you place fits its labels: from the library, quick-add,{" "}
        <strong>Create New Device</strong>, a CSV import, the AI assistant, or an auto-inserted adapter.
        Devices already in a schematic keep whatever width they were saved with, so opening a file
        never shifts its layout.
      </p>
      <p>
        To switch, right-click a device (or one of several selected devices) and choose{" "}
        <strong>Fit Width to Labels</strong> or <strong>Reset to Standard Width</strong>; the menu
        offers whichever applies, and the change is one undo step. A fitted device follows its
        labels — renaming or hiding ports, or changing the label case, resizes it — but connecting
        ports never does. Whenever the width changes, stub tags and hand-drawn bends on the right
        side move with the edge (a hand-drawn route that would fold back on itself goes back to
        auto-routing, and a message says so). Labels too long even for the widest box end in "…"; hover one to
        read it in full. Saved files mark a fitted device with <code>"fitWidth": true</code> in its
        data.
      </p>

      <h2>Signal types</h2>
      <p>
        Every port has a <strong>signal type</strong> that determines its color and connection compatibility. You can
        only connect ports of the <strong>same signal type</strong>, with exceptions where the real hardware
        interoperates: an Allen &amp; Heath <strong>SLink</strong> port connects directly to <strong>dSnake</strong>,
        <strong> DX5</strong>, and <strong>GigaACE</strong> ports, since SLink auto-senses all three protocols.
        EasySchematic includes 74 built-in signal types covering video, audio, data, power, and control:
      </p>
      <table>
        <thead>
          <tr>
            <th>Signal Type</th>
            <th>Color</th>
            <th>Use Case</th>
          </tr>
        </thead>
        <tbody>
          <tr><td colSpan={3}><strong>Video</strong></td></tr>
          <tr><td><strong>SDI</strong></td><td>Blue</td><td>Broadcast video (BNC)</td></tr>
          <tr><td><strong>HDMI</strong></td><td>Red</td><td>Consumer/prosumer video</td></tr>
          <tr><td><strong>DisplayPort</strong></td><td>Dark Teal</td><td>Display connections</td></tr>
          <tr><td><strong>Composite</strong></td><td>Yellow</td><td>Legacy analog video (BNC/RCA)</td></tr>
          <tr><td><strong>Component Video</strong></td><td>Green/Blue/Red</td><td>Legacy analog component video (Y/Pb/Pr, three BNC/RCA)</td></tr>
          <tr><td><strong>VGA</strong></td><td>Dark Blue</td><td>Analog video (DB15)</td></tr>
          <tr><td><strong>S-Video</strong></td><td>Amber</td><td>Legacy Y/C video (Mini-DIN-4)</td></tr>
          <tr><td><strong>DVI</strong></td><td>Deep Blue</td><td>Digital Visual Interface</td></tr>

          <tr><td colSpan={3}><strong>Video over IP</strong></td></tr>
          <tr><td><strong>NDI</strong></td><td>Green</td><td>Network video (NewTek)</td></tr>
          <tr><td><strong>HDBaseT</strong></td><td>Violet</td><td>HDMI over Cat cable</td></tr>
          <tr><td><strong>SRT</strong></td><td>Forest Green</td><td>Streaming protocol</td></tr>
          <tr><td><strong>ST 2110</strong></td><td>Deep Indigo</td><td>SMPTE 2110 IP media transport</td></tr>

          <tr><td colSpan={3}><strong>Audio</strong></td></tr>
          <tr><td><strong>Dante</strong></td><td>Orange</td><td>Network audio (Audinate)</td></tr>
          <tr><td><strong>AVB</strong></td><td>Lime</td><td>Network audio (IEEE 802.1 / TSN, Avnu — Biamp, Meyer, MOTU, PreSonus)</td></tr>
          <tr><td><strong>Analog Audio</strong></td><td>Brown</td><td>XLR/TRS audio</td></tr>
          <tr><td><strong>Speaker-Level</strong></td><td>Brown</td><td>Amplified speaker output (banana, binding post, speakON)</td></tr>
          <tr><td><strong>Bluetooth</strong></td><td>Blue</td><td>Wireless audio (no physical cable)</td></tr>
          <tr><td><strong>AES</strong></td><td>Purple</td><td>Digital audio</td></tr>
          <tr><td><strong>MADI</strong></td><td>Emerald</td><td>Multi-channel digital audio (BNC/fiber)</td></tr>
          <tr><td><strong>S/PDIF</strong></td><td>Light Violet</td><td>Digital audio (coaxial RCA)</td></tr>
          <tr><td><strong>ADAT</strong></td><td>Dark Cyan</td><td>Multi-channel optical audio (TOSLINK)</td></tr>
          <tr><td><strong>Ultranet</strong></td><td>Emerald</td><td>Behringer personal monitoring</td></tr>
          <tr><td><strong>AES50</strong></td><td>Purple</td><td>Klark Teknik/Behringer digital audio</td></tr>
          <tr><td><strong>StageConnect</strong></td><td>Orange</td><td>Yamaha digital audio</td></tr>
          <tr><td><strong>AES67</strong></td><td>Deep Indigo</td><td>AoIP interoperability standard</td></tr>
          <tr><td><strong>YDIF</strong></td><td>Dark Cyan</td><td>Yamaha digital interface</td></tr>
          <tr><td><strong>GigaACE</strong></td><td>Violet</td><td>Allen &amp; Heath proprietary audio network</td></tr>
          <tr><td><strong>DX5</strong></td><td>Lighter Violet</td><td>Allen &amp; Heath DX5 audio network</td></tr>
          <tr><td><strong>SLink</strong></td><td>Light Violet</td><td>Allen &amp; Heath SLink audio network</td></tr>
          <tr><td><strong>SoundGrid</strong></td><td>Deep Violet</td><td>Waves SoundGrid audio network</td></tr>
          <tr><td><strong>fibreACE</strong></td><td>Purple</td><td>Allen &amp; Heath fiber audio network</td></tr>
          <tr><td><strong>dSnake</strong></td><td>Orange</td><td>Allen &amp; Heath dSnake protocol over Cat5</td></tr>
          <tr><td><strong>Digilink</strong></td><td>Indigo</td><td>Avid/Digidesign Digilink audio I/O (HD/HDX)</td></tr>
          <tr><td><strong>BLU link</strong></td><td>Blue</td><td>BSS/Harman Soundweb London digital audio bus</td></tr>

          <tr><td colSpan={3}><strong>Network</strong></td></tr>
          <tr><td><strong>Ethernet</strong></td><td>Teal</td><td>Network data</td></tr>
          <tr><td><strong>Fiber</strong></td><td>Amber</td><td>Fiber optic</td></tr>

          <tr><td colSpan={3}><strong>Control / Data</strong></td></tr>
          <tr><td><strong>USB</strong></td><td>Pink</td><td>USB connections</td></tr>
          <tr><td><strong>Thunderbolt</strong></td><td>Indigo</td><td>High-speed I/O</td></tr>
          <tr><td><strong>DMX</strong></td><td>Dark Red</td><td>Lighting control (XLR-5)</td></tr>
          <tr><td><strong>GPIO</strong></td><td>Warm Gray</td><td>General purpose I/O</td></tr>
          <tr><td><strong>Contact Closure</strong></td><td>Slate</td><td>Dry-contact relay outputs / inputs</td></tr>
          <tr><td><strong>Sensor</strong></td><td>Gray</td><td>Sensor input (occupancy, daylight, contact)</td></tr>
          <tr><td><strong>Control Voltage</strong></td><td>Amber</td><td>0–10 V control voltage (lighting dimmers, modular synths)</td></tr>
          <tr><td><strong>RS-422</strong></td><td>Deep Violet</td><td>Machine control</td></tr>
          <tr><td><strong>RS-485</strong></td><td>Violet</td><td>Multi-drop serial control</td></tr>
          <tr><td><strong>RS-232 / Serial</strong></td><td>Gray</td><td>RS-232 serial control (DB9, captive screw); RS-422 and RS-485 have their own types</td></tr>
          <tr><td><strong>Tally</strong></td><td>Rose</td><td>Tally/status indicators</td></tr>
          <tr><td><strong>Art-Net</strong></td><td>Amber</td><td>Lighting network protocol (Ethernet)</td></tr>
          <tr><td><strong>sACN</strong></td><td>Yellow</td><td>Streaming ACN lighting protocol</td></tr>
          <tr><td><strong>nLight</strong></td><td>Golden Amber</td><td>Acuity nLight architectural lighting control bus (over Cat5/RJ45)</td></tr>
          <tr><td><strong>IR</strong></td><td>Orange</td><td>Infrared control</td></tr>
          <tr><td><strong>DX Link</strong></td><td>Blue</td><td>AMX/Harman control network</td></tr>
          <tr><td><strong>eBUS</strong></td><td>Slate</td><td>Crestron eBUS control bus</td></tr>
          <tr><td><strong>Cresnet</strong></td><td>Magenta</td><td>Crestron Cresnet control bus</td></tr>
          <tr><td><strong>Yamaha DCP</strong></td><td>Teal</td><td>Yamaha DCP wall-controller link (MTX/MRX/DME7 to DCP panels, over Cat5/RJ45)</td></tr>
          <tr><td><strong>Extron Expansion</strong></td><td>Slate</td><td>Extron proprietary expansion bus</td></tr>
          <tr><td><strong>POTS</strong></td><td>Gray</td><td>Plain old telephone service / analog phone line</td></tr>
          <tr><td><strong>MIDI</strong></td><td>Fuchsia</td><td>Musical instrument digital interface</td></tr>

          <tr><td colSpan={3}><strong>Sync / Clock</strong></td></tr>
          <tr><td><strong>Genlock</strong></td><td>Slate</td><td>Sync/timing reference</td></tr>
          <tr><td><strong>Word Clock</strong></td><td>Slate</td><td>Clock sync reference</td></tr>
          <tr><td><strong>Timecode</strong></td><td>Cyan</td><td>Timecode synchronization</td></tr>
          <tr><td><strong>DARS</strong></td><td>Slate</td><td>Digital Audio Reference Signal</td></tr>
          <tr><td><strong>GPS</strong></td><td>Emerald</td><td>GPS timing reference</td></tr>

          <tr><td colSpan={3}><strong>Streaming</strong></td></tr>
          <tr><td><strong>RF</strong></td><td>Magenta</td><td>Radio frequency (wireless, antenna)</td></tr>
          <tr><td><strong>RTMP</strong></td><td>Red</td><td>Real-Time Messaging Protocol</td></tr>
          <tr><td><strong>RTSP</strong></td><td>Orange</td><td>Real-Time Streaming Protocol</td></tr>
          <tr><td><strong>MPEG-TS</strong></td><td>Gold</td><td>MPEG Transport Stream</td></tr>

          <tr><td colSpan={3}><strong>Power</strong></td></tr>
          <tr><td><strong>Power</strong></td><td>Dark Amber</td><td>Power connections</td></tr>
          <tr><td><strong>L1 (Phase A)</strong></td><td>Black</td><td>Three-phase power, Phase A</td></tr>
          <tr><td><strong>L2 (Phase B)</strong></td><td>Red</td><td>Three-phase power, Phase B</td></tr>
          <tr><td><strong>L3 (Phase C)</strong></td><td>Blue</td><td>Three-phase power, Phase C</td></tr>
          <tr><td><strong>Neutral</strong></td><td>Gray</td><td>Neutral conductor</td></tr>
          <tr><td><strong>Ground</strong></td><td>Green</td><td>Safety ground / earth</td></tr>

          <tr><td colSpan={3}><strong>Other</strong></td></tr>
          <tr><td><strong>Custom</strong></td><td>User-defined</td><td>Custom signal types for anything not covered above</td></tr>
        </tbody>
      </table>

      <h2>Adding ports in bulk</h2>
      <p>
        In the device editor, <strong>+ Bulk Add</strong> in any port section header creates a
        numbered range of ports at once. Pick a <strong>prefix</strong>, the <strong>from</strong> and
        <strong> to</strong> numbers, the <strong>signal type</strong> and the <strong>connector</strong>.
        The connector starts on the signal{"'"}s usual one, so a fiber switch can get SFP ports without
        editing each Ethernet port afterwards. Untick <strong>Space before number</strong> to name ports
        "Port1" instead of "Port 1". The preview line shows the names before you add them.
      </p>
      <p>
        On a patch panel or wall plate, <strong>+ Bulk Add</strong> in <strong>Passthrough Circuits</strong>{" "}
        asks for a <strong>Rear</strong> and a <strong>Front</strong> connector instead of one, and the
        signal starts on <em>(inherits from connection)</em>, so each circuit takes the signal of whatever
        is connected to it. Pick a signal instead to fix one, as most library panels do.
        See <a href="/patch-panels">Patch Panels &amp; the Patch Bay → Make your own patch panel</a>.
      </p>

      <h2>Port sections</h2>
      <p>
        Devices with many ports can organize them into <strong>sections</strong> — logical groupings like "Video",
        "Audio", "Control". Sections appear as labeled dividers within the port columns.
      </p>

      <h2>Exclusive ports</h2>
      <p>
        When a device has separate jacks on one signal path — a front-panel input that overrides the rear
        one — only one of them can be in use. In the device editor, click a port{"'"}s <strong>Ex</strong> badge
        and give those ports the same <strong>Exclusive group</strong> name. Connecting a second port of the
        group is still allowed, but a warning names the device and both ports, and their labels get an
        amber wavy underline (hover a label for details; the underline stays off exports and print). Leave the group blank for ports that work together.
      </p>
      <p>
        A group only spans one device. On a device with expansion slots, each installed card{"'"}s ports form
        their own groups, so two identical cards — or a card and the chassis — that use the same group name
        don{"'"}t warn about each other.
      </p>

      <h2>Expansion slots</h2>
      <p>
        Some devices have <strong>expansion slots</strong> — swappable card bays that accept different I/O cards.
        This mirrors real hardware: a router chassis might have empty slots you populate with SDI, HDMI, or fiber
        cards depending on the job.
      </p>
      <ul>
        <li><strong>Right-click a slot</strong> on a device to see available cards and swap one in</li>
        <li>Each card contributes its own ports to the parent device</li>
        <li>Slots show the currently installed card name (or "Empty" if unoccupied)</li>
        <li>Swapping a card removes the old card's ports and adds the new card's ports</li>
        <li>In the device editor, <strong>+ Add Slot</strong> adds one bay; <strong>+ Bulk Add</strong>{" "}
          creates a numbered range at once (e.g. Slot 1–16) for large modular frames</li>
      </ul>
      <p>
        Some expansion cards have their own <strong>sub-slots</strong> — for example, a network
        I/O card with SFP or QSFP bays for swappable transceivers. These nested slots work the
        same way: right-click to swap modules in or out. The sub-slot{"'"}s ports are added to the
        parent device alongside the card{"'"}s own ports.
      </p>
      <p>
        If the library doesn{"'"}t have your card, pick <strong>+ Create custom card...</strong> in a slot{"'"}s
        card list in the device editor. When you <strong>Save as User Template</strong>, every installed card
        becomes that slot{"'"}s default card — your own custom cards included — and the modules you fitted in a
        card{"'"}s sub-slots are kept too, so each device placed from the template comes out with the same cards
        in the same slots. If a default card can{"'"}t be found when a device is placed (a custom card you{"'"}ve
        since deleted, say), its slot stays empty and a message names the device, slot and card.
      </p>

      <h2>Connector types</h2>
      <p>
        Each port can have a <strong>connector type</strong> (XLR-3, HDMI, RJ45, etc.) that determines physical
        cable compatibility. To set it, open the device editor, click the port{"'"}s connector and type in the
        search box: names like "euroblock" work as well as "Phoenix". The usual connectors for the port{"'"}s
        signal are listed first, and the rest follow in groups. The same list is used for patch panel jacks,{" "}
        <strong>+ Bulk Add</strong> and custom cards.
      </p>
      <p>
        Some connectors are <strong>combo types</strong> — for example, an XLR/TRS Combo jack
        accepts both XLR-3 and 1/4" TRS plugs. EasySchematic handles these automatically: connecting a TRS cable
        to a combo jack shows no mismatch and the cable schedule labels it correctly.
      </p>
      <table>
        <thead>
          <tr>
            <th>Connector</th>
            <th>Cable Type</th>
          </tr>
        </thead>
        <tbody>
          <tr><td colSpan={2}><strong>Video</strong></td></tr>
          <tr><td>BNC</td><td>Coaxial</td></tr>
          <tr><td>HD-BNC</td><td>Coaxial (high-density; reaches BNC through an adapter cable)</td></tr>
          <tr><td>HDMI</td><td>HDMI</td></tr>
          <tr><td>DisplayPort</td><td>DisplayPort</td></tr>
          <tr><td>DVI</td><td>DVI</td></tr>
          <tr><td>Mini HDMI</td><td>Mini HDMI</td></tr>
          <tr><td>Micro HDMI</td><td>Micro HDMI</td></tr>
          <tr><td>Mini DisplayPort</td><td>Mini DisplayPort</td></tr>
          <tr><td>VGA (DB15)</td><td>VGA</td></tr>

          <tr><td colSpan={2}><strong>Audio</strong></td></tr>
          <tr><td>XLR-3</td><td>XLR</td></tr>
          <tr><td>XLR-5</td><td>XLR-5</td></tr>
          <tr><td>Mini XLR</td><td>Mini XLR</td></tr>
          <tr><td>XLR/TRS Combo</td><td>XLR</td></tr>
          <tr><td>{"1/4\" TRS (6.35mm)"}</td><td>{"1/4\" TRS"}</td></tr>
          <tr><td>{"1/4\" TS (6.35mm)"}</td><td>{"1/4\" TS"}</td></tr>
          <tr><td>3.5mm TRS</td><td>3.5mm TRS</td></tr>
          <tr><td>RCA</td><td>RCA</td></tr>
          <tr><td>TOSLINK</td><td>TOSLINK</td></tr>
          <tr><td>DIN-5</td><td>DIN-5</td></tr>
          <tr><td>speakON</td><td>speakON</td></tr>
          <tr><td>XLR-4</td><td>XLR-4</td></tr>
          <tr><td>Mini-DIN 4-pin</td><td>S-Video cable</td></tr>
          <tr><td>Mini-DIN 7-pin</td><td>Mini-DIN-7</td></tr>
          <tr><td>2.5mm TRS</td><td>2.5mm TRS</td></tr>

          <tr><td colSpan={2}><strong>Network / Data</strong></td></tr>
          <tr><td>RJ45</td><td>Cat6</td></tr>
          <tr><td>EtherCon</td><td>Cat6 (EtherCon)</td></tr>
          <tr><td>SFP/SFP+</td><td>SFP Fiber</td></tr>
          <tr><td>LC Fiber</td><td>LC Fiber</td></tr>
          <tr><td>SC Fiber</td><td>SC Fiber</td></tr>
          <tr><td>ST Fiber</td><td>ST Fiber</td></tr>
          <tr><td>opticalCON</td><td>opticalCON Fiber</td></tr>
          <tr><td>QSFP</td><td>QSFP Fiber</td></tr>
          <tr><td>QSFP-DD</td><td>QSFP-DD Fiber</td></tr>
          <tr><td>MPO/MTP</td><td>MPO Fiber</td></tr>
          <tr><td>RJ11</td><td>RJ11</td></tr>
          <tr><td>RJ12</td><td>RJ12</td></tr>

          <tr><td colSpan={2}><strong>USB</strong></td></tr>
          <tr><td>USB-A</td><td>USB</td></tr>
          <tr><td>USB-B</td><td>USB</td></tr>
          <tr><td>USB-C</td><td>USB-C</td></tr>
          <tr><td>USB Mini-B</td><td>USB</td></tr>
          <tr><td>USB Micro-B</td><td>USB</td></tr>

          <tr><td colSpan={2}><strong>D-Sub / Serial</strong></td></tr>
          <tr><td>DB9</td><td>DB9</td></tr>
          <tr><td>DB15</td><td>DB15</td></tr>
          <tr><td>DB25</td><td>DB25</td></tr>
          <tr><td>DB37</td><td>DB37</td></tr>
          <tr><td>D-Sub 7W2</td><td>D-Sub 7W2</td></tr>
          <tr><td>Phoenix</td><td>Phoenix</td></tr>
          <tr><td>Terminal Block</td><td>Terminal Block</td></tr>

          <tr><td colSpan={2}><strong>Power</strong></td></tr>
          <tr><td>powerCON</td><td>powerCON</td></tr>
          <tr><td>powerCON TRUE1</td><td>powerCON TRUE1</td></tr>
          <tr><td>Edison</td><td>Edison</td></tr>
          <tr><td>IEC C13/C14</td><td>IEC C13/C14 (kettle lead — inlet C14, outlet C13)</td></tr>
          <tr><td>IEC C5</td><td>IEC C5</td></tr>
          <tr><td>IEC C7</td><td>IEC C7</td></tr>
          <tr><td>IEC C15</td><td>IEC C15</td></tr>
          <tr><td>IEC C20</td><td>IEC C20</td></tr>
          <tr><td>CEE Schuko (7/3/4)</td><td>Schuko</td></tr>
          <tr><td>CEE French Power (7/5/7)</td><td>French Power</td></tr>
          <tr><td>CEE Europlug (7/16)</td><td>Europlug (mates into Schuko and French sockets directly)</td></tr>
          <tr><td>UK Power (BS 1363)</td><td>UK Power (needs an adapter to anything else)</td></tr>
          <tr><td>CEE17 16A / 32A / 63A / 125A 1P+N+E (blue, 230V)</td><td>CEE17 1P 230V (IEC 60309) — the same rating mates directly; a different rating needs an adapter; 1-phase and 3-phase are incompatible</td></tr>
          <tr><td>CEE17 16A / 32A / 63A / 125A 3P+N+E (red, 400V)</td><td>CEE17 3P 400V (IEC 60309) — the same rating mates directly; a different rating needs an adapter; 1-phase and 3-phase are incompatible</td></tr>
          <tr><td>L5-20</td><td>L5-20</td></tr>
          <tr><td>L6-20</td><td>L6-20</td></tr>
          <tr><td>L6-30</td><td>L6-30</td></tr>
          <tr><td>L21-30</td><td>L21-30</td></tr>
          <tr><td>Cam-Lok</td><td>Cam-Lok</td></tr>
          <tr><td>Socapex</td><td>Socapex</td></tr>
          <tr><td>DC Barrel</td><td>DC Barrel</td></tr>
          <tr><td>Kycon 4-pin</td><td>Kycon 4-pin (locking DC power)</td></tr>

          <tr><td colSpan={2}><strong>Speaker</strong></td></tr>
          <tr><td>L-Acoustics SC32</td><td>SC32</td></tr>
          <tr><td>PA-COM 8-pin</td><td>PA-COM 8-pin</td></tr>
          <tr><td>Banana</td><td>Speaker Wire</td></tr>
          <tr><td>Binding Post</td><td>Speaker Wire</td></tr>
          <tr><td>Binding Post/Banana</td><td>Speaker Wire</td></tr>

          <tr><td colSpan={2}><strong>RF</strong></td></tr>
          <tr><td>Reverse TNC</td><td>Reverse TNC</td></tr>
          <tr><td>SMA</td><td>SMA</td></tr>

          <tr><td colSpan={2}><strong>Other</strong></td></tr>
          <tr><td>Multi-pin</td><td>Multi-pin</td></tr>
          <tr><td>Wireless</td><td>—</td></tr>
          <tr><td>None</td><td>—</td></tr>
          <tr><td>Other</td><td>Other</td></tr>
        </tbody>
      </table>
      <p>
        <strong>Bare wire connectors</strong> — Phoenix and Terminal Block ports are universally compatible with any
        other connector type, since there's no physical connector at the panel — the cable lands straight in the
        block. EasySchematic skips the adapter prompt for these connections.
      </p>

      <h2>Connector gender</h2>
      <p>
        Most connectors have a <strong>gender</strong> (male or female) that affects what cable you actually need. EasySchematic
        infers gender automatically from the connector type and direction — for example, an XLR-3 input is female and
        an XLR-3 output is male, while powerCON inlets are male and outlets are female. Fixed-gender connectors
        (RJ45, HDMI, USB-C, etc.) are always the same regardless of direction.
      </p>
      <p>
        For connectors where gender genuinely varies in real gear (XLR family, powerCON, IEC, Cam-Lok, banana, speakON,
        BNC, TRS), the port editor shows a <strong>gender override dropdown</strong> next to the connector type. Set this when
        the device's actual hardware doesn't follow the default convention — for instance, a ground-loop isolator with
        male XLR inputs.
      </p>
      <p>
        Gender flows into the <strong>cable schedule</strong>. A cable plug is always the <em>opposite</em> gender of the port it
        mates with — a male plug fits a female socket. For a normal device-to-device run (female input, male output),
        that's a standard M-F cable, and the pack list shows the plain cable name.
      </p>
      <p>
        When both endpoints share a gender, the cable label gets a suffix reflecting the cable's own ends. Cables that
        are always male to male, such as Cat6, HDMI and BNC, go by their plain name:
      </p>
      <ul>
        <li>Two female XLR ports (e.g. two jacks on a patch panel) need an <strong>M-M</strong> cable — male plugs on both ends</li>
        <li>Two male ports (rare — e.g. two appliance-side IEC inlets wired back-to-back) need an <strong>F-F</strong> cable</li>
      </ul>

      <h2>Community types</h2>
      <p>
        Beyond the built-in tables above, moderators on the{" "}
        <a href="https://devices.easyschematic.live" target="_blank" rel="noopener noreferrer">community device database</a>{" "}
        can add <strong>community signal types</strong>, <strong>connector types</strong> and <strong>device types</strong> without
        an app update. The app loads them with the device library and keeps the last copy for offline use. A community
        signal has its own color and cable ID prefix; a community connector lists what it mates with directly and what it
        reaches through an adapter cable, which the cable schedule names as an adapter run. A device that uses a type your
        copy of the app doesn{"'"}t know yet still opens: the port shows the raw type name in gray. This build ships with:
      </p>
      <CommunityTypes />

      <h2>Your own custom types</h2>
      <p>
        When nothing built-in or community fits (a show-comms line, a WECO power connector, a vendor control bus), make
        your own. Every signal, connector and device type picker in the device editor and the card creator ends with{" "}
        <strong>+ New signal type…</strong>, <strong>+ New connector type…</strong> or <strong>+ New device type…</strong>.
        Choosing it opens a small form; when you create the type, the picker you came from selects it.
      </p>
      <ul>
        <li>
          <strong>Check the suggestions first.</strong> As you type a name, the form lists existing types that look like
          the same thing (built-in, community, yours, or ones the open file brought). <strong>Use this</strong> picks one
          of those instead.
        </li>
        <li>
          <strong>Signals</strong> need a color, a group and a default connector. The color has to read on both the light
          and dark canvas and must not print as gray in DXF; if it doesn{"'"}t pass, the form offers the nearest color that
          does (<strong>Use suggested</strong>). The cable name and cable ID prefix are filled in from the name unless you
          change them.
        </li>
        <li>
          <strong>Connectors</strong> list what they <em>mate with</em> directly and what they <em>adapt to</em> through an
          adapter cable. A connector always mates with its own kind, so a WECO 3-pin with nothing listed connects only to
          other WECO 3-pin ports. A run to a connector it adapts to shows in the cable schedule as an adapter run, like
          {" "}<code>HD-BNC to BNC Adapter</code>.
        </li>
        <li><strong>Device types</strong> need a category.</li>
      </ul>
      <p>
        <strong>Files carry their types.</strong> Your types are kept in this browser, and every file you save includes the
        definitions of the custom types it uses. A coworker who opens the file sees the same names and colors without
        having your types. If their library has a type with the same identity but a different definition, the file{"'"}s
        version is used in that drawing and their library keeps its own. Device archives (File ▸ Save Device Archive)
        include your types too, and devices imported into your library bring the types their ports use.
      </p>
      <p>
        <strong>Managing them:</strong> <strong>Preferences ▸ Custom types</strong> lists your types. <strong>Edit</strong>{" "}
        changes the name, color, group and the other fields, and the canvas updates right away. <strong>Delete</strong> works
        only when no port, connection or device in the open drawing or your device library uses the type, and no other type
        of yours names it; otherwise it tells you what still uses it. The same tab lists types the open file brought that
        your library doesn{"'"}t have, with <strong>Add to my library</strong> so you can use them in other drawings.
      </p>
      <p>
        Exports use your types like built-in ones: the PDF, the cable schedule and the reports show the name and color, and
        the DXF puts each custom signal on its own colored layer named after it.
      </p>

      <h2>Patch panels</h2>
      <p>
        Patch panels (RJ45 panels, BNC video bays, XLR audio bays, fiber panels, TT bantam patch bays, D-series panels such as the Penn Elcom R2269-1UK-16) are bidirectional
        pass-throughs with ports on two physical faces. EasySchematic models them as a special device type:
      </p>
      <ul>
        <li>Each port is a <strong>passthrough circuit</strong> — one jack pair with a rear (field) connector and a
            front (patch) connector, which can differ. The device editor lists them under{" "}
            <strong>Passthrough Circuits</strong>, with a rear and a front connector on each row</li>
        <li>On the canvas each circuit is one row, with the <strong>Rear</strong> side on the left and the{" "}
            <strong>Front</strong> side on the right under a header for each</li>
        <li>Rear and front default to the same gender — patch bays typically have female sockets on both faces, so an
            XLR cable connecting two front ports shows up as <code>XLR M-M</code> (male plugs on both cable ends) in the pack list</li>
        <li>Connections work the same way as any other device — drag from one face to wherever the cable physically goes</li>
        <li>Ports that aren{"'"}t circuits, like a power inlet on an active panel, go under{" "}
            <strong>Other ports (power, control, network)</strong></li>
      </ul>
      <p>
        Built-in templates cover RJ45 (12/24/32/48-port), BNC video, XLR audio, fiber LC, TT bantam audio, and D-series
        (16/24/32-way) patch panels in common port counts. To build one the library doesn{"'"}t have, see{" "}
        <a href="/patch-panels">Patch Panels &amp; the Patch Bay → Make your own patch panel</a>.
      </p>
      <p>
        A dedicated <strong>Patch Panel Schedule</strong> report (Menu → Reports → Patch Panels) lists every port of every
        patch panel in the schematic — one row per port, including unconnected ones. Each row shows the panel, room, face,
        position, connector, gender, and what's connected on the remote end (device, port, room, cable ID, cable type,
        signal, length). Group by Panel, Panel Room, Signal Type, or Face. An occupancy badge at the top of the report
        shows how many ports on each panel are used so you can spot free capacity at a glance.
      </p>

      <h2>Editing devices</h2>
      <p>
        <strong>Double-click</strong> any device to open the device editor. From there you can:
      </p>
      <ul>
        <li>Rename the device</li>
        <li>Edit identity fields — <strong>manufacturer</strong>, <strong>model number</strong>, <strong>category</strong>, and a <strong>reference URL</strong> (spec sheet link)</li>
        <li>Add, remove, or reorder ports</li>
        <li>Change port signal types and directions</li>
        <li>Set a custom body color, or use the separate <strong>header color picker</strong> to set the header bar color independently</li>
        <li>Save as a reusable user template, or set it as a project preset</li>
        <li>Revert to the original template defaults or the active preset</li>
        <li>Press <strong>Ctrl+Enter</strong> (or <strong>Cmd+Enter</strong> on Mac) from any field to apply changes and close the editor</li>
        <li>Close without applying with <strong>Cancel</strong>, the <strong>×</strong>, <strong>Esc</strong>, or a click
          outside the editor. If you{"'"}ve changed anything, the editor asks first — <strong>Discard changes?</strong> with{" "}
          <strong>Keep editing</strong> (the default) or <strong>Discard</strong> — so a stray click or key can{"'"}t throw
          away your edits. Changing a value and putting it back doesn{"'"}t count as a change</li>
        <li>Slot changes (adding or removing a slot, swapping its card) take effect as you make them, so Cancel or
          Discard doesn{"'"}t take them back — use Ctrl+Z while the editor is open. Cancelling a device you just
          created with <strong>Create New Device</strong> removes it completely, slots and all</li>
        <li>Press <strong>Ctrl+Z</strong> (<strong>Cmd+Z</strong>) to undo the last port or slot change — a Bulk Add;
          adding, duplicating, removing or dragging a port; adding (or bulk-adding) or removing a slot; swapping a
          slot{"'"}s card or creating a custom card — and <strong>Ctrl+Shift+Z</strong> or <strong>Ctrl+Y</strong> to redo
          it. Undoing a step keeps later renames. Inside a text field, Ctrl+Z undoes your typing as usual. The
          editor{"'"}s undo history ends when you Apply or Cancel, and the canvas undo history is left alone while the
          editor is open</li>
        <li>Set a <strong>hostname</strong> for network-addressable devices</li>
        <li>Toggle the <strong>venue-provided</strong> flag to mark devices supplied by the venue</li>
      </ul>

      <h3>Cost &amp; procurement</h3>
      <p>
        Open the <strong>Cost &amp; Procurement</strong> section of the device editor to record how a device is
        being bought and tracked:
      </p>
      <ul>
        <li><strong>Unit Cost</strong> — counts toward the pack list{"'"}s project total</li>
        <li><strong>Serial Number</strong></li>
        <li>
          <strong>Source</strong> — <strong>Own stock</strong>, <strong>Being procured</strong> or{" "}
          <strong>Other contractor</strong>
        </li>
        <li><strong>Cold spare</strong> — a backup unit that is packed but not wired in</li>
        <li><strong>Note</strong> — free text, such as an order number</li>
      </ul>
      <p>
        Serial numbers, spares and notes are in the pack list CSV, and you can turn on their columns in the
        pack list PDF layout. See <a href="/pack-list">Pack List &amp; Reports</a>.
      </p>

      <h3>Default header color</h3>
      <p>
        If you would rather not set the header color device by device, pick a default under{" "}
        <strong>Preferences → Display → Device header color</strong>. There are two settings:
      </p>
      <ul>
        <li>
          <strong>Default for new devices</strong> — your own preference, applied in every project
          you open on that computer.
        </li>
        <li>
          <strong>This project only</strong> — an override saved inside the schematic file, so it
          travels with the drawing and wins over your personal default wherever it is set.
        </li>
      </ul>
      <p>
        Either way the color is applied as each device is placed — from the library, as a custom
        device, through a CSV import, or as an auto-inserted adapter. Devices already on the canvas
        keep the colors they have; change one from the device editor's header color picker. A
        device keeps its own header color through a <strong>Swap Device...</strong>, and a device
        that has no header color at all picks one up from the replacement model if that model was
        saved with one.
      </p>
      <p>
        A header color is the device's color everywhere it is drawn, not only on the canvas. It
        also stands in for the device's own color in the rack elevation, the rack SVG and PDF
        exports, the face plate editor, and the DXF export. So a default header color makes every
        new device share one color in those views rather than being colored by device type — leave
        the default unset, or clear a device's header color in the device editor, if you want that
        color coding back.
      </p>

      <h3>A color saved on a template or a preset wins</h3>
      <p>
        Set a device's header color and then save it — <strong>Save as User Template</strong>,{" "}
        <strong>Update User Template</strong>, <strong>Update as Custom</strong>, or{" "}
        <strong>Save as Preset</strong> — and the color is saved with it. Every device placed from
        that template, or from that template's project preset, comes out that color no matter what
        the two default settings say. So the full order, highest first:
      </p>
      <ol>
        <li>The color saved on the template's <strong>project preset</strong></li>
        <li>The color saved on the <strong>template</strong> itself</li>
        <li>The project override — <strong>This project only</strong></li>
        <li>Your personal <strong>Default for new devices</strong></li>
        <li>None of them — the device is drawn in the theme's own surface color</li>
      </ol>
      <p>
        Only a color you pick yourself is saved this way. A device that is merely wearing one of
        the default colors — every device is painted with whatever default was in force when it was
        placed — saves a template that says nothing about color, so the defaults keep deciding for
        it exactly as before. Clear a device's header color with <strong>Reset</strong> beside the
        picker before saving to put a template or preset back in that state.
      </p>

      <h3>Where each setting lives</h3>
      <p>
        Most of this travels with the drawing, and one piece never does.
      </p>
      <ul>
        <li>
          The <strong>project override</strong> and the <strong>project presets</strong> are written
          into the schematic file, so they reach anyone who opens it.
        </li>
        <li>
          <strong>User templates</strong> are written into the file as well, header color and all —
          and opening that file installs any template the reader doesn't already have into their own
          device library. So a header color you save onto a user template follows the template onto
          your colleagues' machines, where it outranks their project overrides in their other
          drawings too. Save a color onto a shared template deliberately.
        </li>
        <li>
          Your personal <strong>Default for new devices</strong> is the one thing that stays on the
          computer you set it on. It is never written into the file.
        </li>
      </ul>
      <p>
        That last point matters when a file moves between machines. The personal default is consulted
        only at the moment a device is placed, so opening the same schematic somewhere else shows{" "}
        <strong>Not set</strong> under <strong>Preferences → Display</strong> unless that machine has
        its own preference — and new devices added there take <em>that</em> machine's preference.
        Devices already in the drawing are unaffected: their colors were stamped on when they were
        placed and travel in the file like any other device property. If you want a color the whole
        team's drawings agree on, set it as the project override, or save it onto the templates and
        presets everyone places from.
      </p>

      <h2>Swapping devices</h2>
      <p>
        Right-click any device and choose <strong>Swap Device...</strong> to replace it with a
        different model — graduate a blank placeholder into a real device, upgrade a 32x32 matrix
        router to a 64x64, or substitute one brand for another — without redrawing the connections
        that touch it.
      </p>
      <p>
        Picking a replacement opens a port-mapping dialog that auto-suggests where each existing
        connection should land on the new device, in this priority order:
      </p>
      <ol>
        <li>Same template port lineage (matches across versions of the same template)</li>
        <li>Same port label and direction (e.g. "INPUT 1" on a 3232 maps to "INPUT 1" on a 6464)</li>
        <li>Same signal type, connector, and direction</li>
        <li>Same signal type and direction (with a connector-mismatch badge)</li>
        <li>Drop the connection</li>
      </ol>
      <p>
        Direction is never crossed automatically — an output never maps to an input unless you
        explicitly pick it from the dropdown, in which case a red warning shows.
      </p>
      <p>
        If the new device has <strong>expansion slots</strong> and one of the connections you're
        trying to keep needs ports the new device doesn't have on its base panel, the dialog will
        automatically install a matching card into a compatible empty slot. For example, swapping
        a dedicated DisplayPort source to a chassis that only has DisplayPort via expansion cards
        will auto-install the card needed to host those four DisplayPort connections. Auto-installed
        cards show up as checkboxes — uncheck one to drop the connections it satisfies instead.
      </p>
      <p>
        Cards already installed in the old device's slots are <strong>carried over</strong> to
        matching empty slots on the new device by slot family. If no matching slot exists, the
        dialog lists the cards that couldn't be carried so you can re-add them by hand.
      </p>
      <p>
        Per-port customizations follow the connection to its new home — custom port labels (e.g.
        "Camera Bay A" instead of "INPUT 1"), network configuration on Ethernet/AoIP ports, port
        notes, PoE draw, and gender overrides are all preserved. Per-device customizations like
        custom hostname, short name, and label-wrap preference also survive the swap. The device keeps
        its identity, so rack placements and undo history continue to work.
      </p>
      <h3>Swapping a patch panel</h3>
      <p>
        When you swap a panel that has connections patched through it in the{" "}
        <a href="/patch-panels">Patch Bay</a>, each patch moves to the jack with the same label, number or
        position on the new panel and keeps its cable labels and lengths. The dialog lists them all under{" "}
        <strong>Patches</strong>.
      </p>
      <p>
        <strong>Check that list before you confirm.</strong> It marks every patch that will be lost and says
        why, for example because the new panel has fewer jacks or the connector doesn{"'"}t fit. To keep one,
        pick another jack for it from the dropdown. When a patch is lost, its connection stays on the schematic
        but no longer runs through the panel.
      </p>
      <p>
        The footer summarizes how many connections will be remapped or dropped, and how many patches will be
        kept or lost, before you commit. The whole swap is a single undo step.
      </p>

      <h2>Port flipping</h2>
      <p>
        By default, input ports appear on the <strong>left</strong> side of a device and output ports on
        the <strong>right</strong>. Any port can be <strong>flipped</strong> to appear on the opposite side.
      </p>
      <ul>
        <li><strong>Right-click a port</strong> in the device editor to flip it</li>
        <li>Flipped ports show a small arrow indicator so you can tell at a glance</li>
        <li>Useful for creating left-to-right signal flow or matching physical rack layouts</li>
        <li>Bidirectional ports can also be flipped to swap which side they default to</li>
      </ul>

      <h2>Physical dimensions</h2>
      <p>
        Devices can store physical size data — <strong>height</strong>, <strong>width</strong>,
        and <strong>depth</strong> in millimeters, plus <strong>weight</strong> in kilograms.
        Set these in the <strong>Physical Dimensions</strong> section of the device editor. This data is
        stored per device and included in device templates.
      </p>
      <p>
        Dimensions drive several features in the <a href="/racks">Rack Builder</a>:
      </p>
      <ul>
        <li>
          <strong>Auto-classification</strong> — a heuristic looks at width and height to decide
          whether a device is full-rack (≈482 mm panel), half-rack (≈220 mm), shelf-only (small
          desktop gear), or oversize (won&apos;t fit a 19&quot; rack). Drop a small device on an
          empty slot and EasySchematic creates a 1U shelf and centers it at natural width.
        </li>
        <li>
          <strong>Side-view depth conflicts</strong> surface when a deeper device extends past the
          rack&apos;s depth or collides with rear-mounted gear.
        </li>
        <li>
          <strong>Per-rack stats</strong> — the rack page sums U used, total weight, and power draw
          across placed devices.
        </li>
      </ul>
      <p>
        To make one device a fixed rack size — a desktop unit with rack ears, say, or an oddly sized
        half-rack box — set its <strong>Rack Form</strong> and <strong>Height (mm)</strong> in that section.
        Rack Form decides whether it mounts full width, half width or on a shelf, and the height decides how
        many U it takes. The steps are in{" "}
        <a href="/racks">Rack Builder → Setting a device&apos;s rack size</a>.
      </p>

      <h2>Face-plate editor</h2>
      <p>
        EasySchematic renders each device&apos;s front panel with real connector icons in the
        <a href="/racks"> rack view</a> once <strong>Show face-plate detail (advanced)</strong> is on in the{" "}
        <strong>View Options</strong> panel. Right-click a device on a rack and choose{" "}
        <strong>Edit Face-Plate Layout</strong> to fine-tune the layout — drag ports to custom positions,
        snap-to-grid, multi-select for align / distribute, add custom labels, and reset to
        auto-layout if you go off the rails.
      </p>
      <p>
        78 of the 102 built-in connector types have their own icon drawn at real-world millimeter
        dimensions from manufacturer specs (the rest use a generic one), with three levels of detail:
        dots when zoomed out, silhouettes at mid-zoom, and detailed icons (pin patterns, slot
        orientations, blade arrangements) when zoomed in close.
        A custom layout belongs to that one device and is saved with the schematic. It isn{"'"}t
        saved into templates, so a device placed from a template starts with the automatic layout.
      </p>

      <h2>Auxiliary data</h2>
      <p>
        Each device can display up to 5 lines of <strong>auxiliary text</strong> at the bottom
        of the device on the canvas. Use these for things like firmware
        versions, or any other per-device metadata you want on the drawing. Serial numbers, costs and
        purchasing notes have their own fields under <strong>Cost &amp; Procurement</strong>. Set auxiliary lines in the device editor
        under <strong>Auxiliary Data</strong>.
      </p>
      <p>Each line can be either free text, a bound device property, or a mix of both:</p>
      <ul>
        <li>
          <strong>Custom text</strong> — just type whatever you want in the row.
        </li>
        <li>
          <strong>Bind to a device property</strong> — click the <strong>+</strong> button next to
          a row and pick a field. A token like <code>{"{{hostname}}"}</code> gets inserted at the
          cursor. The device shows the current value of that field and updates automatically
          whenever the field changes.
        </li>
        <li>
          <strong>Mix text and tokens</strong> — tokens can sit inside free text. For example,
          typing <code>IP: </code> and then inserting the Hostname field gives{" "}
          <code>IP: {"{{hostname}}"}</code>, which renders on the device as <code>IP: studio-mixer-3</code>.
        </li>
        <li>
          <strong>Live preview</strong> — rows containing a token show a muted{" "}
          <code>→ preview</code> line below the input while you edit, so you can see what the
          device will actually display.
        </li>
      </ul>
      <h3>Available fields</h3>
      <ul>
        <li><strong>Identity</strong> — Device Name, Hostname, Manufacturer, Model Number, Device Type</li>
        <li><strong>Power</strong> — Power Draw, Power Capacity, PoE Budget, Voltage</li>
        <li><strong>Physical</strong> — Weight, Width, Height, Depth</li>
        <li><strong>Cost</strong> — Unit Cost</li>
        <li><strong>Ports</strong> — Total, Input, Output, Bidirectional, Connected</li>
      </ul>
      <p>
        Units are added automatically — Power fields render as <code>450 W</code>, physical
        dimensions as <code>482 mm</code>, weight as <code>12.3 kg</code>, and cost as <code>$1,299.00</code>.
        If a bound field is empty on that device, the token resolves to nothing, so{" "}
        <code>Weight: {"{{weightKg}}"}</code> becomes <code>Weight: </code>. Unknown token names
        (typos) are left as literal text so mistakes are visible.
      </p>
      <p>
        <em>Not yet supported:</em> per-port fields like a specific port's IP address, VLAN, or
        MAC. Those live on individual ports rather than the device itself and aren't bindable in
        this version.
      </p>

      <h2>Port notes</h2>
      <p>
        Each port has an optional <strong>notes</strong> field for documenting specific usage —
        patch panel destinations, signal descriptions, or configuration details. Set notes per
        port in the device editor. Port notes appear in applicable reports.
      </p>

      <h2>Network configuration</h2>
      <p>
        Devices can have a <strong>hostname</strong> field, set in the device editor. Network-capable
        ports (Ethernet, NDI, Dante, AVB, SRT, HDBaseT, AES67, ST 2110) can also have per-port network
        configuration:
      </p>
      <ul>
        <li><strong>IP address</strong>, <strong>subnet mask</strong>, and <strong>gateway</strong></li>
        <li><strong>VLAN ID</strong></li>
        <li><strong>DHCP</strong> enabled/disabled</li>
        <li><strong>Link speed</strong></li>
        <li><strong>PoE power draw</strong> (watts)</li>
      </ul>
      <p>
        Network config is entered in the device editor under each port's settings. This data feeds
        into the <a href="/pack-list">Network Report</a>.
      </p>

      <h3>Showing IP addresses on the drawing</h3>
      <p>
        Choose <strong>View → Show IP Addresses</strong>, or tick <strong>Show IP addresses</strong> in the{" "}
        <strong>View Options</strong> panel, to print each port{"'"}s IP address beside it. A port set to DHCP
        shows <strong>DHCP</strong>. It is off by default.
      </p>
      <ul>
        <li>
          When space is tight the start of the address is cut off, like <code>…20.15</code>, or the address is
          left out. Move the devices further apart to see it in full. The{" "}
          <a href="/pack-list">Network Report</a> always lists every address
        </li>
        <li>Addresses also appear in Print View and in PNG, SVG, PDF and DXF exports</li>
        <li>
          <strong>The setting travels with the file.</strong> If it is on when you share a schematic, whoever
          opens it sees the addresses. Turning it off hides them on the drawing, but they are still in the
          file: anyone who opens it can turn them back on
        </li>
      </ul>

      <h3>USB-C Power Delivery</h3>
      <p>
        Ports with a USB-C connector get two per-port wattage
        fields — how much the port <em>delivers</em> (a charger, dock, or laptop port) and how much it{" "}
        <em>draws</em> (a bus-powered device). Unlike PoE, USB-C doesn't share one budget across ports,
        so the rating lives on each port rather than the device. When a connection's source delivers
        less than the connected device draws, the cable is flagged with an amber undersupply warning.
      </p>
    </>
  );
}
