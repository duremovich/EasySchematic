export default function RacksPage() {
  return (
    <>
      <h1>Rack Builder</h1>

      <p>
        Rack pages give you a dedicated drawing surface for designing rack elevations alongside your
        signal flow. Devices live in one place — drop them on the schematic, place them in a rack,
        and edits to either side stay in sync. Connections, port assignments, and device specs are
        shared by reference; nothing is duplicated.
      </p>

      <h2>Pages and tabs</h2>
      <p>
        A schematic file can hold multiple pages. The tab bar at the top of the window, under the menu bar, shows the
        main schematic plus any rack pages and print sheets you&apos;ve added. Click a tab to switch
        views, drag tabs to reorder, and right-click for rename / duplicate / delete.
      </p>
      <ul>
        <li><strong>Schematic</strong> — the signal flow page (always present, always first)</li>
        <li><strong>Rack page</strong> — holds one or more rack elevations side by side</li>
        <li><strong>Print sheet</strong> — paper-sized layout page for composing rack views into a printable drawing (see <a href="/print-sheets">Print Sheets</a>)</li>
      </ul>
      <p>
        Add a rack page with the <strong>+</strong> button at the right end of the tab bar. Add a
        print sheet with the <strong>📄+</strong> button next to it.
      </p>

      <h2>Creating a rack</h2>
      <p>
        On a rack page, click <strong>Add Rack</strong> in the sidebar to open the rack wizard.
        Choose a preset or build a custom rack:
      </p>
      <ul>
        <li><strong>42U Floor Rack</strong> — standard full-height AV rack</li>
        <li><strong>25U / 16U Floor Rack</strong> — half-height and short floor-standing</li>
        <li><strong>12U / 6U Wall Mount</strong> — wall-mounted enclosure</li>
        <li><strong>4U / 8U Desktop</strong> — tabletop or portable</li>
        <li><strong>45U / 12U Open 2-Post</strong> — relay racks (open frame, no rear rails)</li>
        <li><strong>42U Open 4-Post</strong> — open-frame 4-post rack</li>
      </ul>
      <p>
        Custom mode lets you set rack type, height in U, and depth in mm directly. You can place
        multiple racks on a single page — useful for laying out an equipment room.
      </p>
      <p>
        Double-click a rack&apos;s label to rename it, either on the rack itself or in the sidebar. To
        change its type, height or depth later, or to enter a <strong>Rack cost</strong> for the{" "}
        <a href="/pack-list">pack list</a>, right-click an empty slot and choose{" "}
        <strong>Edit Rack…</strong>.
      </p>

      <h2>Placing devices</h2>
      <p>
        The rack page sidebar shows all devices on the schematic that aren&apos;t yet placed in a
        rack. Drag from the sidebar onto a rack to place a device. The drop preview shows exactly
        where the device will land — green for valid, red for blocked.
      </p>
      <p>
        EasySchematic uses each device&apos;s physical dimensions (<strong>width</strong>,{" "}
        <strong>height</strong> and <strong>depth</strong> in millimeters, set in the device editor or on
        the community template) to decide how it fits:
      </p>
      <ul>
        <li>
          <strong>Full-rack devices</strong> (≈482 mm panel, whole-U height) snap directly into rack
          slots, occupying the panel from rail to rail.
        </li>
        <li>
          <strong>Half-rack devices</strong> (≈220 mm panel) take the left or right half of the row,
          whichever side you drop them on. If that side is taken, the device goes on the other one.
        </li>
        <li>
          <strong>Shelf-only devices</strong> (small DI boxes, half-width DSPs, desktop gear that
          isn&apos;t rack-mountable) auto-create a 1U shelf and sit on top at their natural width.
          The drop preview shows a slim shelf bar so you can see what&apos;s about to happen.
        </li>
        <li>
          <strong>Oversize devices</strong> (anything wider than a 19&quot; panel — speakers, large
          consoles) are rejected with a toast. They won&apos;t fit.
        </li>
        <li>
          <strong>Unknown</strong> (no dimensions) is placed full width.
        </li>
      </ul>
      <p>
        If that comes out wrong for a device, set its size yourself — see{" "}
        <em>Setting a device&apos;s rack size</em> below.
      </p>
      <p>
        You can also work from the schematic: right-click a device and pick a rack under{" "}
        <strong>Place in Rack</strong> to put it in the lowest free space on the front of that rack, or
        choose <strong>Show in Rack</strong> to jump to the rack page it is already on.
      </p>

      <h2>Setting a device&apos;s rack size</h2>
      <p>
        Each device has its own rack size. Set it by hand when a device lands on a shelf but should bolt
        to the rails, comes out half width when it should be full, or takes up the wrong number of U:
      </p>
      <ol>
        <li>
          <strong>Double-click</strong> the device on the schematic, or right-click it in the rack and
          choose <strong>Edit Device</strong>.
        </li>
        <li>
          Scroll down and click <strong>Physical Dimensions</strong> to open that section.
        </li>
        <li>
          Set <strong>Rack Form</strong>. This decides how the device mounts:{" "}
          <strong>Full width (19&quot;)</strong> goes rail to rail, <strong>Half width (9.5&quot;)</strong>{" "}
          takes half a row, and <strong>Shelf only</strong> always sits on a shelf.{" "}
          <strong>Auto (from size)</strong>, the default, works it out from the width and height.
        </li>
        <li>
          Set <strong>Height (mm)</strong>. This decides how many U the device takes: enter 44 for 1U, 89
          for 2U, 133 for 3U (1U is 44.45 mm, and the height is rounded to the nearest U).
        </li>
        <li>
          Click <strong>Apply</strong>, then drag the device from the rack page sidebar into the rack.
        </li>
      </ol>
      <ul>
        <li>
          <strong>Already in a rack?</strong> A new height shows right away, but a new{" "}
          <strong>Rack Form</strong> only takes effect the next time you place the device. Right-click it,
          choose <strong>Remove from Rack</strong>, and drag it in again.
        </li>
        <li>
          <strong>Rack Form is followed however you place the device</strong>: by dragging, with{" "}
          <strong>Place in Rack</strong> or with <strong>Auto-Populate</strong>. The last two give each shelf
          device its own new shelf.
        </li>
        <li>
          <strong>Only the height?</strong> Right-click the device in the rack, type a number next to{" "}
          <strong>Height</strong> and click <strong>Set</strong>. This changes the height saved on the
          device. If the new height would overlap something or run past the top of the rack, a message
          says so and nothing changes. Devices on a shelf don&apos;t have this field.
        </li>
        <li>
          <strong>Placing the same device often?</strong> The rack size belongs to that one device. Click{" "}
          <strong>Save as User Template</strong> in the device editor to keep it for the next one you
          place.
        </li>
      </ul>
      <h3>Devices with no height data</h3>
      <p>
        When a device has no height, EasySchematic guesses 1U to 4U from its type and number of ports. The
        device carries an amber tag such as <strong>⚠ 2U?</strong> in the rack, and the line under the rack
        counts it as <strong>unknown height</strong>, here and on rack PDFs and print sheets. Set the
        height either way described above to clear it.
      </p>

      <h2>Front, rear, and side views</h2>
      <p>
        Toggle between <strong>Front</strong>, <strong>Rear</strong>, and <strong>Side</strong>{" "}
        views from the rack toolbar.
      </p>
      <ul>
        <li>
          <strong>Front view</strong> renders devices with their face plates, connector icons, and
          mounting holes.
        </li>
        <li>
          <strong>Rear view</strong> shows the back of each device. Front-mounted gear appears as a
          striped occupancy ghost so you can see what&apos;s on the other side. Rear placement is
          blocked on 2-post racks (no rear rails to mount to).
        </li>
        <li>
          <strong>Side view</strong> shows a cross-section: device depth from front and rear rails,
          shelf-mounted gear at real depth, and any depth conflicts that would prevent the rack
          door from closing. Each device is labelled with its name, here and in the PDF exports.
        </li>
      </ul>

      <h2>Accessories</h2>
      <p>
        Right-click an empty slot and choose <strong>Add Accessory</strong> to add a rack accessory:
      </p>
      <ul>
        <li><strong>Shelf</strong> — surface for non-rack devices (auto-created when you drop a shelf-only device)</li>
        <li><strong>Vent panel</strong> — passive ventilation, rendered with hatching</li>
        <li><strong>Blank panel</strong> — solid filler</li>
        <li><strong>Drawer</strong> — pull-out drawer</li>
        <li><strong>Cable manager</strong> — horizontal cable management</li>
        <li><strong>Fan unit</strong> — active cooling</li>
      </ul>
      <p>
        Accessories live in the schematic file alongside placements and survive rack moves and
        page duplication.
      </p>

      <h2>Shelf-mounted devices</h2>
      <p>
        Devices on a shelf can be dragged horizontally to position them along the shelf, or dragged
        across to a different shelf. Snap guides appear during drag — gravity-snap to the shelf
        floor or stack on top of another device. Rotated devices wrap their labels and recompute
        truncation as needed.
      </p>

      <h2>Linking rooms to racks</h2>
      <p>
        A schematic room can be linked to a rack so the rack page knows which devices belong in it.
        Right-click the room, choose <strong>Edit Properties...</strong>, click the
        button under <strong>Equipment Rack</strong> so it reads <strong>Yes</strong>, then choose the rack page
        and the rack under <strong>Linked Rack</strong>. The{" "}
        <strong>Linked Rack</strong> choice appears once the schematic has a rack page.
      </p>
      <p>Once linked:</p>
      <ul>
        <li>
          The rack header shows a <strong>link badge</strong> with the room name. Click it to jump
          back to the room on the schematic.
        </li>
        <li>
          The rack sidebar groups unracked devices by linked room.
        </li>
        <li>
          An <strong>Auto-Populate</strong> button above the rack places every device from the linked room
          that isn&apos;t in a rack yet. It works around devices and accessories already in the rack,
          including devices from other rooms. A message says how many were placed and how many were
          skipped because they have no height data, are too wide for a rack, or there was no space left for
          them on the front.
        </li>
        <li>
          Devices outside any linked room are listed under <strong>Other Unracked</strong> at the bottom of
          the sidebar.
        </li>
      </ul>

      <h2>Context menus</h2>
      <p>What you get depends on what you right-click:</p>
      <ul>
        <li>
          <strong>Empty slot</strong> — Add Accessory, Edit Rack…, Delete Rack.
        </li>
        <li>
          <strong>Device</strong> — Height, Edit Face-Plate Layout (when face-plate detail is on), Edit
          Device, Remove from Rack.
        </li>
        <li>
          <strong>Device on a shelf</strong> — Rotate (lay on side) or Lay flat, Edit Device, Remove from
          shelf (unrack).
        </li>
        <li>
          <strong>Accessory</strong> — change its label, height and (for a shelf) depth, or remove it.
        </li>
      </ul>

      <h2>Face-plate editor</h2>
      <p>
        On the schematic page, open the <strong>View Options</strong> panel and turn on{" "}
        <strong>Show face-plate detail (advanced)</strong>. Then right-click a device in a rack and choose{" "}
        <strong>Edit Face-Plate Layout</strong> to open the face-plate editor — a WYSIWYG layout tool for
        arranging connectors on the device&apos;s front panel.
      </p>
      <ul>
        <li>Drag ports to custom positions; snap-to-grid for clean alignment</li>
        <li>Shift+click and Ctrl+A for multi-select; align (left/center/right/top/middle/bottom) and distribute (horizontal/vertical) tools</li>
        <li>Add custom labels — drag, resize, edit text, set typography</li>
        <li>Reset to auto-layout to start over</li>
        <li>Undo and redo (Ctrl+Z / Ctrl+Shift+Z) inside the modal</li>
        <li>Renders at canonical rack dimensions — what you see in the editor matches what the rack page draws</li>
      </ul>
      <p>
        Connector icons are drawn at real-world millimeter dimensions from manufacturer specs. The
        rack view picks an appropriate level of detail based on zoom: dots far out, silhouettes at
        mid-zoom, and detailed icons (with pin patterns, slot orientations, etc.) when zoomed in
        close. EasySchematic ships with 102 built-in connector types covering virtually every
        connector you&apos;d find on AV gear; 78 of them have their own detailed icon, and the rest
        draw with a generic one.
      </p>

      <h2>Auto-shelf at a glance</h2>
      <p>
        If you&apos;ve been hitting the &quot;but this device isn&apos;t rack-mountable&quot; wall —
        DI boxes, half-width DSPs, line drivers, lavalier receivers, anything desktop-sized — drop
        it on an empty slot anyway. EasySchematic creates a 1U shelf and centers the device on it
        at its real width. No more 90 mm boxes painted as full 19&quot; panels.
      </p>

      <h2>Cascading deletions</h2>
      <p>
        Removing a device from the schematic also removes its rack placement (and the toast message
        tells you which rack). Deleting a rack removes all placements and accessories on it but
        leaves the underlying schematic devices alone — they go back to the unracked sidebar.
        Deleting a rack page asks for confirmation if any racks are linked to rooms.
      </p>

      <h2>Saving and undo</h2>
      <p>
        Rack pages, racks, placements, and accessories are saved alongside the schematic in the
        same file (and to cloud storage). Every meaningful change captures an undo snapshot —
        Ctrl+Z works the same as on the schematic page, including across page boundaries.
      </p>
    </>
  );
}
