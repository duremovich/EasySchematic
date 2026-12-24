export default function PatchPanelsPage() {
  return (
    <>
      <h1>Patch Panels &amp; the Patch Bay</h1>

      <p>
        In a real installation a cable rarely runs straight from device to device — it lands on a
        patch panel, crosses a patch lead, and continues to its destination. The <strong>Patch Bay </strong>
        page lets you document that path <em>without</em> drawing the panel into your schematic: the
        drawing stays a clean single-line diagram, while the Patch Bay tracks exactly which panel
        port every cable lands on.
      </p>

      <h2>Adding the Patch Bay page</h2>
      <p>
        Click the <strong>🔌+</strong> button in the page tab bar (next to the rack and print sheet
        buttons). The Patch Bay is a single project-wide page — it shows every patch panel in the
        project, whether the panel is placed on the schematic or is <em>virtual</em>.
      </p>

      <h2>Virtual panels</h2>
      <p>
        Use <strong>+ Add panel</strong> in the Patch Bay sidebar to create a <strong>virtual panel </strong>
        from the device library. Virtual panels never appear on the schematic and never affect
        connection routing, but they are real project devices: they show up in the pack list, the
        patch panel schedule, and can be placed in rack elevations. You can convert a virtual panel
        to an on-schematic device (and back) from the sidebar — converting to virtual is only
        possible while the panel has no drawn connections.
      </p>

      <h2>Make your own patch panel</h2>
      <p>
        If the library doesn{"'"}t have your panel — say the venue{"'"}s own tie-line panels — build it
        once and it{"'"}s offered in <strong>+ Add panel</strong> from then on:
      </p>
      <ol>
        <li>
          In the device library sidebar click <strong>Create New Device</strong> →
          <strong> Start Blank</strong>.
        </li>
        <li>
          Name it, and set <strong>Device Type</strong> to <strong>Patch Panel</strong> (under
          Infrastructure).
        </li>
        <li>
          In <strong>Passthrough Circuits</strong>, click <strong>+ Bulk Add</strong>. Enter a prefix
          (<code>DMX</code>, <code>XLR</code>, <code>LAN</code>…) and the range, pick the
          <strong> Rear</strong> and <strong>Front</strong> connectors, and leave the signal on
          <em> (inherits from connection)</em> unless the panel only ever carries one signal. Each
          circuit is one jack pair — a rear (field) connector and a front (patch) connector — and its
          label is what the Patch Bay prints over the jack.
        </li>
        <li>
          Click <strong>Save as User Template</strong>. The panel now appears in the Patch Bay{"'"}s
          <strong> + Add panel</strong> list and in your device library. Then click
          <strong> Apply</strong>: the panel you just built is placed on the schematic. If you don{"'"}t
          want it in the drawing, hover it in the Patch Bay sidebar and choose
          <strong> Make virtual</strong>.
        </li>
      </ol>
      <p>
        Individual circuits can still be fine-tuned afterwards — a different connector or gender on
        one face, or a fixed signal — in the circuit{"'"}s row in the editor. Ports that aren{"'"}t
        circuits, like a power inlet or a control port on an active panel, go under
        <strong> Other ports (power, control, network)</strong> below the circuits. Cloning an existing library
        panel from <strong>Create New Device</strong> works too, if one is close to what you need.
      </p>

      <h2>Patching a connection</h2>
      <p>
        Two ways to route a connection through a panel port:
      </p>
      <ul>
        <li>
          On the Patch Bay page, find the connection in the sidebar cable list and click
          <strong> Patch…</strong> — open ports light up; click one to assign. Click a port on a
          second panel to add another hop (device → panel → panel → device), then press
          <strong> Done</strong> or <kbd>Esc</kbd>.
        </li>
        <li>
          On the schematic, right-click any connection and choose <strong>Patch via Panel…</strong> —
          you'll land on the Patch Bay with assign mode already active.
        </li>
      </ul>
      <p>
        <strong>Unpatch</strong> (sidebar) removes all hops from a connection. Deleting a panel
        removes its assignments but never deletes the connections themselves.
      </p>

      <h2>Cable numbering: one signal, several physical cables</h2>
      <p>
        A patched connection is one signal but two or three physical cables, and reports treat it
        that way. Each segment inherits the connection's cable ID with a letter suffix:
        <code> E001</code> becomes <code>E001-A</code> (device → panel), <code>E001-B</code> (panel →
        panel or panel → device), and so on. The schematic keeps showing the base ID.
      </p>
      <p>
        Double-click any segment chip in the Patch Bay to <strong>override its label</strong> (marked
        with ✏️) — useful when the tie lines have their own numbering scheme. Overrides flow through
        every report.
      </p>

      <h2>Reading the panel view</h2>
      <p>
        Each panel renders as a front face with one jack per port. Above each jack is its position
        number and the port{"'"}s own label (<code>DMX1</code>, <code>XLR3</code>…), so identical
        connectors can be told apart; the connector type is printed inside the jack, as a short name if
        the full one doesn{"'"}t fit. Long labels are
        shortened — hover a jack for the full label and both faces{"'"} connectors. Under every occupied port two
        chips show the circuit: <strong>◀</strong> the cable coming in and <strong>▶</strong> the cable going
        out, each with its cable ID and far-end device. Unless you flip the panel, signals come in at the
        rear (field) side and go out at the front (patch) side. Hovering any chip, jack, or sidebar cable row highlights the whole circuit
        across every panel it passes through. When a hidden adapter sits between the panel and the device, the
        chip names the device; an adapter you can see on the schematic is named itself. Ports wired by drawing connections to an on-schematic
        panel appear too, read-only — manage those on the canvas.
      </p>

      <h2>Flipping in and out</h2>
      <p>
        Some panels run the other way: sources arrive on the front and leave from the rear. Click{" "}
        <strong>⇄ Flip in/out</strong> beside the panel{"'"}s name to switch it from <em>rear in, front out</em>{" "}
        to <em>front in, rear out</em>. The Patch Bay page, the printed strips and the Patch Panel Schedule all
        follow. Your connections and patches stay as they are, but the cable type of a patch can change where a
        jack has different connectors on its two sides. If a patch no longer fits its connectors after the flip,
        a message lists the ports to check.
      </p>

      <h2>Printing</h2>
      <ul>
        <li>
          <strong>Print strips (PDF)</strong> — designation strips at 100% physical scale, sized to
          the 19″ rack opening (450.85&nbsp;mm). Strips wider than the page are split into runs with
          cut marks: print at 100% (no fit-to-page), cut, join, and slide into the panel's label
          holder. Each port shows its incoming source over its outgoing destination.
        </li>
        <li>
          <strong>Schedule report…</strong> — opens the Patch Panel Schedule: one row per port with
          rear/front cable IDs, remote devices, rooms, and lengths. Patched (virtual) assignments and
          physically drawn connections appear side by side, with the same cable numbers as the
          schematic. Export to CSV or PDF from the Reports dialog. The PDF mirrors the table on
          screen — same columns in the same order, same filter, grouping and sort — so use the
          tab's <strong>Columns</strong> menu to decide what a printed schedule shows. The CSV
          always exports every column and every row, so a spreadsheet has the full data to work
          from.
        </li>
      </ul>

      <h2>Patchbay normalling</h2>
      <p>
        In a normalled patchbay, a source circuit (the top jack) feeds another circuit (the jack
        below it) while nothing is patched in. Set it on a pass-through circuit in the device
        editor: under <strong>Normal</strong>, pick the circuit it normals to, then choose{" "}
        <strong>Full normal</strong>, <strong>Half normal</strong> or <strong>Non-normal</strong>.
        Leaving it as <strong>Pass-through only</strong> gives a circuit with no pair.
      </p>
      <ul>
        <li>
          <strong>Normal top row to bottom row</strong> pairs the whole bay at once: the first half
          of the circuits is the top row, the second half the bottom row.
        </li>
        <li>
          Normalled circuits are tagged on the Patch Bay page, and the schedule's Normalling
          column names the other end.
        </li>
        <li>
          Templates, presets and JSON import keep normalling. In JSON, give each port an{" "}
          <code>id</code>, then set <code>normalledTo</code> (the other port's id) and{" "}
          <code>normalling</code> (<code>full</code>, <code>half</code> or <code>none</code>) on the
          source circuit only.
        </li>
      </ul>

      <h2>Wall plates</h2>
      <p>
        A wall plate with pass-through circuits behaves like a panel here: it is listed on the
        Patch Bay page, offered by <strong>+ Add panel</strong>, printed on the strips PDF, and
        connections can be patched through it.
      </p>

      <h2>Notes on ports and cables</h2>
      <ul>
        <li>A port's note appears in the <strong>Port Notes</strong> column of the Patch Panel Schedule and the Cable Schedule.</li>
        <li>
          Type a note about a cable in the Cable Schedule's <strong>Notes</strong> column. Both
          columns are off in the Cable Schedule PDF until you turn them on in the PDF layout.
        </li>
      </ul>

      <h2>Good to know</h2>
      <ul>
        <li>
          Swapping a panel for another model moves each patch to the jack with the same label, number or
          position. Before you confirm, the dialog lists the patches that will be lost — see{" "}
          <a href="/devices-and-ports">Devices &amp; Ports → Swapping devices</a>.
        </li>
        <li>Copy/pasting a patched connection pastes it <em>unpatched</em> — two cables can't share one physical port.</li>
        <li>
          Each side of a jack takes one connection, unless the port is set to multi-connect. A jack that is
          patched here counts as in use, so you can{"'"}t draw a connection to it on the schematic until you
          unpatch it.
        </li>
        <li>
          A connection can only be patched through a port whose connector actually mates with it —
          an SDI run on BNC won't land in an RJ45 panel. Signal type isn't checked, since a panel is
          signal-agnostic conduit: running AES3 through an analog XLR panel is fine.
        </li>
        <li>
          Drawing a connection onto a jack on the schematic is less strict: a connector that won't mate
          the jack offers an adapter on the device side of the jack, or <strong>Connect Anyway</strong>,
          like any other port (see <em>Connections → Adapters</em>). If the jack
          refuses the end of a connection you are moving, a message says why and the connection stays where it
          was.
        </li>
        <li>Estimated lengths (from room distances) apply to whole runs, not per-segment; enter segment lengths via the label override editor or the cable schedule.</li>
        <li>
          Normalling describes how the bay is wired. It doesn't yet create a signal path: signal
          tracing and the cable reports follow only what you have connected or patched.
        </li>
      </ul>
    </>
  );
}
