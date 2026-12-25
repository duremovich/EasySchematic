export default function PackListPage() {
  return (
    <>
      <h1>Pack List &amp; Reports</h1>

      <p>
        The <strong>Pack List</strong> generates a bill of materials from your schematic — a summary of every device,
        cable and rack you need. Open it from the <strong>Reports</strong> menu in the menu bar.
      </p>

      <h2>Browsing the pack list</h2>
      <p>
        The pack list has these tabs:
      </p>
      <ul>
        <li><strong>Devices</strong> — every device in your schematic with quantity, manufacturer, model number, model, type, and room</li>
        <li>
          <strong>Cables</strong> — cable counts summarized by cable type, signal type, and route.
          <strong> Adapters</strong> (passive dongles, cable adapters, barrels) appear at the bottom of the
          cables tab with their own section header. Active converters appear in the devices tab instead.
        </li>
        <li>
          <strong>Accessories</strong> — cable accessories, when the schematic has any
        </li>
        <li>
          <strong>Racks</strong> — the racks on your rack pages, with quantity, type, height, room and cost.
          Identical racks share a row. This tab appears once the schematic has a rack
        </li>
      </ul>
      <p>
        Turn on <strong>Group by Room</strong> for devices, or group cables by path or category.
        When grouping is off, identical items are merged into a single row with a combined count.
      </p>
      <p>
        Adapters always appear in the pack list even when <strong>hidden</strong> on the schematic — the pack
        list is the complete bill of materials. Connections marked as <strong>direct-attach</strong> (where the
        adapter plugs directly into a device) are excluded from cable counts since no separate cable is needed.
      </p>

      <h2>Cost tracking</h2>
      <p>
        Devices, cables and racks can each have an optional <strong>unit cost</strong>. When anything has a
        cost, a <strong>Project Total</strong> box at the top of the pack list adds it all up. Costs are
        included in the CSV for budgeting and quoting.
      </p>
      <ul>
        <li><strong>Devices</strong> — <strong>Unit Cost</strong> under <strong>Cost &amp; Procurement</strong> in the device editor</li>
        <li><strong>Cables</strong> — the <strong>Unit Cost</strong> column on the pack list{"'"}s <strong>Cables</strong> tab</li>
        <li>
          <strong>Racks</strong> — on the rack page, right-click an empty slot, choose{" "}
          <strong>Edit Rack…</strong> and fill in <strong>Rack cost</strong>
        </li>
      </ul>
      <p> Devices flagged
        as <strong>venue-provided</strong> are distinguished in the pack list so you can
        separate house gear from rental gear.
      </p>

      <h2>Cable schedule</h2>
      <p>
        The <strong>Cable Schedule</strong> is a per-connection wiring report available from the same
        Reports menu. It lists every connection in your schematic with:
      </p>
      <ul>
        <li><strong>Cable ID</strong> — editable identifier for each cable</li>
        <li><strong>Source and destination</strong> — device names, port names, and rooms</li>
        <li><strong>Signal type</strong> and <strong>cable type</strong></li>
        <li><strong>Connector types</strong> at each end (with an M-M or F-F suffix when a cable needs the same gender at both ends and that isn't how it normally comes)</li>
        <li><strong>Cable length</strong> — editable per-connection</li>
        <li>
          <strong>Est. length</strong> — auto-calculated from room-to-room distances when both endpoints sit inside
          placed rooms. Use it as a starting point for filling in <em>Cable length</em>, or just rely on it for
          rough budgeting
        </li>
        <li><strong>Gauge</strong> — wire gauge in AWG</li>
        <li><strong>Alias</strong> — another name for the cable, such as the contractor{"'"}s number</li>
        <li><strong>Tested</strong> — tick it when the cable passes, and today{"'"}s date is filled in</li>
        <li><strong>Use</strong> — whether the cable is a <strong>Patch</strong> or <strong>Field</strong> cable</li>
        <li>
          <strong>Src Slot</strong> and <strong>Tgt Slot</strong> — for ports on an expansion card, the slot the
          card is in. A card inside another card reads like <em>Slot 2 / Bay A</em>
        </li>
      </ul>
      <p>
        <strong>Group by</strong> sorts the rows into sections by source room, signal type, cable type, snake, or
        patch / field.
      </p>

      <h3>Sorting on screen</h3>
      <p>
        Click a column header to sort by it, and click again to reverse the order. To sort by more than one
        column, hold <kbd>Shift</kbd> and click the next one: the arrows are numbered to show the order. Shift-click
        a column again to reverse it, and once more to take it out. This works in the Cable Schedule, Patch Panels,
        Network, and Devices reports.
      </p>

      <h3>Choosing columns</h3>
      <p>
        Click <strong>Columns ▾</strong> above the table, or right-click a column header, to pick which columns
        show on screen. <strong>Show all</strong> brings them all back. The two slot columns are off to start
        with. The choice is saved with the schematic. The Patch Panel Schedule has the same menu.
      </p>
      <p>
        The cable schedule PDF has its own column list in the PDF layout, where Gauge, Alias, Tested, Use and the
        slot columns are off until you turn them on. The CSV always has every column.
      </p>

      <h3>Filling in cable IDs</h3>
      <p>
        Cable IDs support <strong>fill series</strong> — select multiple cells, type a value with a number
        (e.g., "SDI-001"), and the tool auto-increments for each selected row. This works the same way
        as device auto-numbering.
      </p>
      <p>
        The cable schedule supports the same PDF export, CSV export, and print preview layout as the pack list.
      </p>

      <h2>Patch panel schedule</h2>
      <p>
        The <strong>Patch Panel Schedule</strong> (Reports menu → Patch Panels) is a dedicated wiring report for
        every patch panel in the schematic. Unlike the cable schedule, it lists <strong>every port of every panel</strong>{" "}
        — including unconnected ones — so you can see free capacity at a glance.
      </p>
      <p>Each row shows the panel, room, face, position, connector, gender, and what's on the remote end:</p>
      <ul>
        <li><strong>Remote device</strong>, <strong>port</strong>, and <strong>room</strong> the panel port is connected to (blank for unused ports)</li>
        <li><strong>Cable ID</strong> — same value the cable schedule uses, so the two reports stay in sync</li>
        <li><strong>Cable type</strong> and <strong>signal type</strong></li>
        <li><strong>Cable length</strong> and <strong>Est. length</strong> — same room-derived estimate as the cable schedule</li>
      </ul>
      <p>
        An <strong>occupancy badge</strong> at the top of the report summarizes how many ports each panel has used
        vs. its capacity. Group rows by <strong>Panel</strong>, <strong>Panel Room</strong>, <strong>Signal Type</strong>,
        or <strong>Face</strong> from the Group by dropdown. Like other reports, it supports PDF, CSV, and print preview.
      </p>

      <h2>Owned Gear &amp; the device list</h2>
      <p>
        The <strong>Owned Gear</strong> library tracks an inventory of devices you own. The{" "}
        <strong>Device List</strong> (Reports → Device List...) compares the devices you've placed against it in
        two columns, <strong>Owned</strong> and <strong>Need</strong> — so a single document tells you what to
        pull off the shelf and what to rent or buy.
      </p>
      <p>
        When the same device is in several rooms, your stock is shared out room by room, in the order the report
        lists them, until it runs out. Any left over is counted in the last room. The figures appear once for each
        device in a room, and its other rows show a dash, so each column adds up to the right total.
      </p>
      <ul>
        <li>
          Choose <strong>View → Show Owned Gear</strong> to add an <strong>Owned Gear</strong> tab to the device
          library sidebar. It shows how many you own, how many this schematic uses, and how many you still need
        </li>
        <li>On the <strong>Devices</strong> tab, hover a template and click <strong>Inv</strong> to add it to your inventory</li>
        <li>Edit quantities in place, or delete an entry to drop it from your inventory</li>
        <li><strong>Export JSON</strong> saves your inventory to a file, and <strong>Import JSON</strong> loads someone else's — useful when several engineers share the same shop</li>
        <li>Matching is done on a stable inventory key (manufacturer + model number + key port specs) so copies of the same template match across schematics even after rename</li>
      </ul>

      <h2>Network report</h2>
      <p>
        The <strong>Network Report</strong> is available from the <strong>Reports</strong> menu.
        It lists all network-addressable ports in your schematic — Ethernet, NDI, Dante, AVB, SRT,
        HDBaseT, AES67, and ST 2110 — with their full network configuration.
      </p>
      <p>Columns include:</p>
      <ul>
        <li><strong>Device name</strong> and <strong>port label</strong></li>
        <li><strong>Room</strong> and <strong>signal type</strong></li>
        <li><strong>Hostname</strong>, <strong>IP address</strong>, <strong>subnet mask</strong>, and <strong>gateway</strong></li>
        <li><strong>VLAN</strong>, <strong>DHCP status</strong>, and <strong>DHCP server</strong> — shows which DHCP server covers each port</li>
        <li><strong>Link speed</strong> and <strong>PoE draw</strong></li>
      </ul>
      <h3>PoE budget</h3>
      <p>
        Any device with a <strong>PoE Source</strong> budget gets a row in the PoE budget summary,
        showing its budget, the load connected to it, and what remains. The status warns when
        more than 80% of the budget is used, and again when the load goes over it. A network
        switch that powers devices but has no budget entered is listed too, as{" "}
        <strong>NO BUDGET SET</strong>. A powered device's draw can be entered in two places, and
        it is only ever counted once:
      </p>
      <ul>
        <li>
          <strong>Per-port PoE draw</strong> — the PoE (W) field on a network port. If any port on
          a device has one, only those port figures count, each against the PoE source its
          connection lands on.
        </li>
        <li>
          <strong>Powered by PoE</strong> — the device-level draw in the device editor. It is used
          only when none of the device's ports has a PoE figure, and it is charged to a single
          PoE source. When a device is cabled to more than one, a source that isn't itself PoE
          powered is preferred, so a PoE-powered switch counts against the switch feeding it. If
          that switch passes on more than its own figure, the devices behind it are added too.
        </li>
      </ul>
      <p>
        A device whose power input port is connected to a power supply isn't counted against
        any PoE budget through its device-level draw, since it isn't drawing from PoE. Stubbed
        connections count the same as drawn ones, and so do devices connected through a patch
        panel or wall plate.
      </p>
      <p>
        This is useful for generating IP address schedules and verifying network configuration
        before a show. The network report supports the same PDF export, CSV export, and print
        preview layout as the pack list.
      </p>

      <h2>Power report</h2>
      <p>
        The <strong>Power Report</strong> is available from the <strong>Reports</strong> menu.
        It has three sections:
      </p>
      <ul>
        <li>
          <strong>Devices</strong> — lists every device with power draw specs: model, device type,
          room, power draw (watts), voltage, and quantity. Identical devices in the same room are
          merged into a single row with a combined count.
        </li>
        <li>
          <strong>Distribution</strong> — lists power distribution devices with: label, room,
          capacity (watts), current load, load percentage, and status. Status is calculated from
          load percentage: <strong>OK</strong> when safely within capacity (under 80%),
          {" "}<strong>Warning</strong> when approaching limits (80–100%),
          and <strong>Overloaded</strong> when exceeding capacity.
        </li>
        <li>
          <strong>By Room</strong> — the power each room takes from the wall and the heat it gives
          off, for circuit and cooling plans. Shown when there is more than one room, in the
          report window and the CSV.
        </li>
      </ul>
      <h3>How PoE is counted</h3>
      <p>
        PoE power is counted once. The switch's row includes the PoE it supplies, because that is
        where it comes out of the wall. The device running on it shows <strong>PoE</strong> instead
        of a wattage, and its heat is counted in the room the device is in. Hover over a figure to
        see how much of it is PoE. Rack totals work the same way.
      </p>
      <ul>
        <li>
          The switch needs a <strong>PoE Source</strong> budget. Without one, devices connected to
          it keep their own power figure.
        </li>
        <li>
          If a switch's power draw is higher than its PoE budget, it's read as a maximum with full
          PoE included, and the budget is taken off to get the switch's own use. A lower figure is
          read as the switch's own use.
        </li>
        <li>
          A device counts as running on its own supply when its power input is connected, or when
          it has a power input and its power draw is more than twice its PoE draw, such as an
          amplifier with a PoE control port. Any other device on PoE is counted at its PoE draw,
          even if its power draw says something else.
        </li>
      </ul>
      <p>
        This is useful for planning power requirements and verifying that your distros have
        enough capacity. The power report supports the same PDF export, CSV export, and print
        preview layout as other reports.
      </p>

      <h2>CSV export</h2>
      <p>
        Click <strong>CSV</strong> to download a spreadsheet-friendly file with the device, cable and rack tables.
        Open it in Excel, Google Sheets, or any spreadsheet tool.
      </p>

      <h2>PDF export &amp; print preview</h2>
      <p>
        Click <strong>PDF</strong> to open the print preview. This is a full report layout editor — what you see
        in the preview is what the exported PDF will look like.
      </p>

      <h3>Page setup</h3>
      <ul>
        <li><strong>Paper size</strong> — Letter, Legal, A4, or Tabloid</li>
        <li><strong>Orientation</strong> — Portrait or Landscape</li>
      </ul>

      <h3>Header &amp; footer</h3>
      <p>
        The header and footer are interactive grid editors, just like the title block editor.
        Click a cell in the preview to select it, then use the sidebar to change its content.
      </p>
      <p>Each cell can display:</p>
      <ul>
        <li><strong>Field</strong> — a value from your show info (show name, venue, designer, date, etc.)</li>
        <li><strong>Static text</strong> — any custom text (e.g., "Pack List")</li>
        <li><strong>Logo</strong> — your uploaded logo image</li>
        <li><strong>Page number</strong> — auto-filled "Page X of Y"</li>
      </ul>
      <p>
        Right-click cells for more options: insert or delete rows and columns, merge cells,
        or change cell content type. Drag the borders between cells to resize columns and rows.
      </p>

      <h3>Table columns</h3>
      <p>
        The sidebar has checkboxes for each column in each table. Uncheck a column to hide it
        from the report. Drag the borders between column headers in the preview to resize columns.
      </p>

      <h3>Grouping</h3>
      <p>
        Each table has a <strong>Group by</strong> dropdown. Devices can be grouped by room,
        and cables can be grouped by signal path. Group headers appear as shaded rows in the report.
      </p>

      <h3>Sorting</h3>
      <p>
        Each table has a <strong>Sort by</strong> dropdown — pick any visible column to sort by,
        then toggle ascending/descending with the arrow button. Once it is set, a <strong>Then by</strong>{" "}
        dropdown appears under it for sorting rows that tie, such as by source room and then by cable ID. Add as
        many levels as you need, and set one to <strong>None</strong> to remove it.
      </p>

      <h3>Multi-page preview</h3>
      <p>
        When your data spans multiple pages, use the <strong>page navigation arrows</strong> in the
        toolbar to preview each page. The preview respects page margins and shows accurate page breaks.
        When a table continues on the next page, column headers are repeated with
        a "(Cont'd)" label.
      </p>

      <h3>Zoom</h3>
      <p>
        Use the <strong>+</strong> / <strong>&minus;</strong> buttons or <strong>Reset</strong> in
        the toolbar to zoom the preview in or out.
      </p>

      <h2>Saving your layout</h2>
      <p>
        All report layout preferences — paper size, orientation, header/footer layout, column visibility,
        grouping, and sorting — are saved with your schematic file. When you export and re-import a
        schematic, your pack list layout comes with it.
      </p>
    </>
  );
}
