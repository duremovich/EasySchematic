export default function PrintingPage() {
  return (
    <>
      <h1>Printing &amp; Title Block</h1>

      <p>
        EasySchematic has a full print workflow: page setup, a configurable title block, and multi-page PDF export.
        This page covers printing the <strong>signal flow schematic</strong>. For paper-based rack
        elevation drawings — multiple rack viewports composed onto a sheet, vector PDF export — see{" "}
        <a href="/print-sheets">Print Sheets</a>.
      </p>

      <h2>Print View</h2>
      <p>
        Toggle <strong>Print View</strong> from the <strong>View</strong> menu or press <strong>F9</strong>. In Print View:
      </p>
      <ul>
        <li>Page boundaries appear as an overlay on the canvas</li>
        <li>Areas outside the canvas origin are dimmed</li>
        <li>Devices and connections within the page boundaries print as-is</li>
      </ul>

      <h2>Page setup</h2>
      <p>The Print View toolbar controls let you configure:</p>
      <ul>
        <li>
          <strong>Paper size</strong> — Standard (Letter, Legal, Tabloid), ISO (A0–A4), ANSI (C/D/E), Architectural (A–E), or custom dimensions
        </li>
        <li><strong>Orientation</strong> — Landscape or Portrait</li>
        <li><strong>Scale</strong> — 0.25x to 2.0x, controlling how much of the canvas fits on each page</li>
        <li>
          <strong>Title Block</strong> — show or hide the title block on every page. Hiding it gives its
          height back to the drawing, so each page holds more of the schematic and the page count can drop.
          The setting is saved with the file, next to the <strong>Signal Key</strong> toggle.
        </li>
        <li>
          <strong>Off-page</strong> — which name to print in the boxes where a cable continues on another
          page: <strong>Device name</strong> or <strong>Short name</strong>. A device without a short name
          shows its device name. The setting is saved with the file.
        </li>
      </ul>

      <h2>Show Info panel</h2>
      <p>
        Open the <strong>Show Info</strong> panel from the right sidebar to fill in project metadata. These fields
        populate the title block:
      </p>
      <ul>
        <li>Show / Project name</li>
        <li>Venue</li>
        <li>Designer</li>
        <li>Engineer</li>
        <li>Date</li>
        <li>Drawing title</li>
      </ul>

      <h2>Title Block</h2>
      <p>
        The title block appears at the bottom of each printed page unless you switch it off with the
        <strong> Title Block</strong> toggle in the Print View toolbar. It has two configuration tabs:
      </p>

      <h3>Data tab</h3>
      <p>Edit the field values that appear in the title block, plus upload a <strong>logo</strong> (PNG or SVG).</p>

      <h3>Layout tab</h3>
      <p>
        An interactive grid editor for customizing the title block layout:
      </p>
      <ul>
        <li>Add or remove rows and columns</li>
        <li>Drag cell boundaries to resize</li>
        <li>Configure each cell's content type (text field, logo, static label)</li>
        <li>Set font size, weight, family, text alignment, and text color per cell</li>
        <li>Merge cells with row and column spans</li>
      </ul>

      <h2>PDF export</h2>
      <p>
        Open the <strong>Export</strong> menu in the menu bar, then choose <strong>Export as PDF</strong> to generate a multi-page PDF
        document matching your Print View settings. Each page includes the title block, unless it is
        hidden in Print View.
      </p>
      <p>
        The drawing is stored as lines and text, so it stays sharp at any zoom and size, and you can search the PDF for a
        device, port or cable ID. A name that is cut off with &ldquo;…&rdquo; on the drawing is cut off in the search too.
        Characters the embedded font doesn&apos;t have, such as Chinese or emoji, are stored as small pictures and can&apos;t be
        searched.
      </p>
      <p>
        When the drawing covers several pages, the labels where a cable leaves a page are links to the page it continues on,
        and stub labels link to the page with the other end.
      </p>
      <p>
        <strong>Export Rack PDF</strong> prints one landscape sheet per rack on the paper size chosen in
        Print View: the front and rear elevations side by side, the side view below them, and a stats
        line. Devices are labelled in all three views, using short names when the schematic is set to.
      </p>

      <h2>One room as a PDF</h2>
      <p>
        Right-click a room and choose <strong>Export Room as PDF</strong> to get that room on a single page,
        with any rooms inside it. The paper size, orientation, title block and signal key come from Print
        View, and the room is scaled to fit the page. Devices in other rooms are left out,
        and each cable that leaves the room is labelled with the device and room it goes to.
      </p>
    </>
  );
}
