export default function RoomsAndGroupingPage() {
  return (
    <>
      <h1>Rooms &amp; Grouping</h1>

      <h2>Rooms</h2>
      <p>
        Rooms are <strong>containers</strong> that represent physical locations — a control booth, a stage, a
        rack room, etc. Devices inside a room move with it when you drag the room.
      </p>

      <h2>Creating rooms</h2>
      <ol>
        <li>Find "Room" in the device library sidebar</li>
        <li>Drag it onto the canvas</li>
        <li>Or <strong>double-click</strong> the canvas, type "room", and press Enter</li>
        <li>Double-click the room label to rename it</li>
      </ol>

      <h2>Parenting devices</h2>
      <ul>
        <li><strong>Drag a device onto a room</strong> — the device becomes a child of that room</li>
        <li><strong>Drag a device out of a room</strong> — the device detaches and becomes independent</li>
        <li>Parenting is based on where the <strong>center</strong> of the device lands</li>
      </ul>
      <p>When a device is parented to a room:</p>
      <ul>
        <li>Its position is stored <strong>relative</strong> to the room</li>
        <li>Moving the room moves all its children</li>
        <li>The device stays visually inside the room's dashed border</li>
      </ul>

      <h2>Subrooms</h2>
      <p>
        Rooms can be nested inside other rooms to represent <strong>equipment locations within a physical space</strong> —
        for example, a rack bay or stage box inside a larger studio room.
      </p>
      <ul>
        <li><strong>Drag a room onto another room</strong> — the inner room becomes a subroom of the outer room</li>
        <li><strong>Drag a subroom out</strong> — it detaches and becomes a top-level room again</li>
        <li>Nesting is <strong>arbitrary depth</strong> — subrooms can contain their own subrooms</li>
        <li>A room <strong>cannot be dropped into one of its own descendants</strong> (circular nesting is blocked)</li>
      </ul>
      <p>
        Subrooms are visually distinct from top-level rooms: they default to a <strong>solid border</strong> and
        a slightly more opaque background. This can still be customized via Room Properties.
      </p>
      <p>
        When a parent room is deleted, its subrooms and devices are <strong>un-parented</strong> rather than deleted,
        preserving their content at the correct absolute position on the canvas.
      </p>
      <p>
        Subrooms can also be created in bulk during CSV import by using a room path like{" "}
        <code>Sanctuary &gt; FOH</code> in a room column — see{" "}
        <a href="/import-export">Files &amp; Exports</a>.
      </p>

      <h2>Resizing rooms</h2>
      <p>
        Select a room to see resize handles on its corners and edges. Drag them to make the room larger or smaller.
        Resize handles snap to other rooms' edges with blue guide lines for precise alignment.
      </p>

      <h2>Room context menu</h2>
      <p>
        <strong>Right-click</strong> a room to open its menu:
      </p>
      <ul>
        <li><strong>Edit Properties...</strong> — opens the Room Properties editor (see below)</li>
        <li><strong>Lock Room / Unlock Room</strong> — toggles whether the room can be dragged</li>
        <li><strong>Mark as Equipment Rack / Remove Equipment Rack</strong> — toggles rack-style rendering</li>
        <li><strong>Open in a Tab</strong> — shows only this room (see below)</li>
        <li><strong>Open to the Side</strong> — shows it in a second pane beside the current one</li>
        <li><strong>Export Room as PDF</strong> — saves just this room as a one-page PDF (see <a href="/printing">Printing</a>)</li>
        <li><strong>Delete Room</strong> and <strong>Delete Room &amp; Contents</strong> — see <em>Deleting rooms</em> below</li>
      </ul>

      <h2>Working on one room at a time</h2>
      <p>
        Open the <strong>Pages</strong> column with the arrow at the left edge. Under <strong>Schematic</strong> it lists
        every room, nested the way they are on the canvas, with the number of devices inside. Racks and other pages follow. <strong>Click a room</strong> to open it in a tab that shows only that room and
        everything in it, subrooms included. Click a building or a floor to see all it contains. The path above the
        canvas leads back up.
      </p>
      <p>
        A room's tab is a view of the same schematic, not a copy, so a change in either place shows in both.
      </p>
      <ul>
        <li>
          A cable that leaves the room ends in a <strong>tag</strong> naming the device, port and room at the
          other end. <strong>Click the tag</strong> to go there; right-click it for the connection's menu.
        </li>
        <li>The cable is still a single connection. The Schematic page draws it whole, and reports count it once</li>
        <li>Neighboring rooms show as a faint outline, so you can see how far the room can grow</li>
        <li>Devices added or moved in the tab stay in the room. To move one elsewhere, use the Schematic page</li>
        <li>
          A tab in <em>italics</em> is replaced by the next room you click. <strong>Double-click</strong> the tab or
          the room to keep it
        </li>
        <li>Closing a tab never deletes anything. Every room and page can be opened again from the column</li>
        <li>Right-click a room in the column for the same menu as on the canvas</li>
      </ul>

      <h2>Split view</h2>
      <p>
        The <strong>Split view</strong> button at the right end of the page tabs opens a second pane beside the
        first, up to four. Any pages can sit side by side: two rooms, a room and the whole schematic, or the
        schematic and a rack. Each pane has only the tabs you open in it.
      </p>
      <ul>
        <li><strong>Drag a cable from a port in one pane to a port in another</strong>, or click one port and then the other</li>
        <li><strong>Drag a room</strong> from the Pages column onto a pane to open it there, or drag a tab from one pane to another</li>
        <li>Rooms you click in the column open in the pane you last clicked, marked with a blue line along its top</li>
        <li>Menus and keyboard shortcuts act on that pane too</li>
        <li>Drag the bar between two panes to resize them. A pane closes with its last tab</li>
      </ul>

      <h2>Locking rooms</h2>
      <p>
        Lock a room to <strong>prevent accidental dragging</strong>. Locked rooms show a lock icon on their
        label and cannot be moved until unlocked. Child devices inside a locked room can still be
        repositioned. Toggle the lock from the right-click context menu. The AI assistant leaves locked
        rooms alone unless you allow it in <strong>Preferences → AI (Beta)</strong>.
      </p>

      <h2>Room styling</h2>
      <p>
        Open the Room Properties editor from the right-click context menu. You can customize:
      </p>
      <ul>
        <li><strong>Label</strong> — the room's display name</li>
        <li><strong>Label size</strong> — adjustable from 9px to 24px</li>
        <li><strong>Background color</strong> — fill color for the room area. The room name switches to black or white when the color would make it hard to read</li>
        <li><strong>Opacity</strong> — how solid the background is, from 0% to 100%. <strong>Default</strong> puts back the standard value</li>
        <li><strong>Border style</strong> — solid, dashed, or dotted</li>
        <li><strong>Border color</strong> — outline color for the room boundary</li>
      </ul>
      <p>
        A strong opacity can hide cables. When one room sits inside another, cables passing behind the inner
        room disappear behind its background as you turn the opacity up. Lower the opacity if a cable seems
        to stop at the edge of a room.
      </p>
      <p>
        PNG, SVG and PDF exports use the opacity you set. DXF has no transparency, so it only approximates
        it: the background is drawn in a lighter solid color.
      </p>

      <h2>Equipment racks</h2>
      <p>
        Mark a room as an <strong>equipment rack</strong> via the right-click context menu
        or the Room Properties editor. Rack-flagged rooms render with rack-style visuals
        on the schematic and are treated as equipment containers in reports.
      </p>
      <p>
        For dedicated rack elevation drawings — drag-to-rack with snap-to-U, front / rear / side
        views, accessories, face-plate editing, and PDF export — use the dedicated{" "}
        <a href="/racks">Rack Builder</a> on its own page tab. The two features are complementary:
        equipment-rack rooms organize devices by physical container on the schematic, while rack
        pages produce the elevation deliverable.
      </p>

      <h2>Linking a room to a rack</h2>
      <p>
        A room on the schematic can be linked to a rack on a rack page so the rack knows which
        devices belong in it. Open the Room Properties editor (right-click →{" "}
        <strong>Edit Properties...</strong>), click the button under{" "}
        <strong>Equipment Rack</strong> so it reads <strong>Yes</strong>, then choose the rack page and the rack
        under <strong>Linked Rack</strong>. The choice appears once the schematic has a rack page.
      </p>
      <p>Once linked:</p>
      <ul>
        <li>
          The rack header on the rack page shows a <strong>link badge</strong> with the room name —
          click it to jump back to the room on the schematic.
        </li>
        <li>
          The rack page sidebar groups unracked devices by linked room, and an{" "}
          <strong>Auto-Populate</strong> button above the rack places them in one go. See{" "}
          <a href="/racks">Rack Builder</a>.
        </li>
        <li>
          Devices that don&apos;t live in any linked room are listed under{" "}
          <strong>Other Unracked</strong> at the bottom of the sidebar.
        </li>
      </ul>

      <h2>Snap guides</h2>
      <p>
        When dragging rooms near other rooms, <strong>blue dashed guide lines</strong> appear to help
        you align edges and centers. The same guides appear during room resizing. Devices also snap
        to room edges when dragged near them.
      </p>

      <h2>Deleting rooms</h2>
      <p>
        When you delete a room, its children (devices and subrooms) are <strong>un-parented</strong> (converted to
        absolute positions) rather than deleted. This prevents accidentally losing device configurations.
        Use <strong>Delete Room &amp; Contents</strong> from the context menu to remove a room and everything inside
        it — including nested subrooms at any depth.
      </p>
    </>
  );
}
