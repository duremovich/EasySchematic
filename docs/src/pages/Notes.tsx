export default function NotesPage() {
  return (
    <>
      <h1>Notes &amp; Annotations</h1>

      <p>
        Notes let you add rich text annotations directly on the canvas — labels, descriptions, revision notes, or
        anything else you need alongside your signal flow.
      </p>

      <h2>Adding notes</h2>
      <p>
        Drag <strong>Note</strong> from the device library sidebar onto the canvas, just like placing a device.
      </p>

      <h2>Editing</h2>
      <p>
        <strong>Double-click</strong> a note to enter edit mode. A formatting toolbar appears above the note with the
        following options:
      </p>
      <ul>
        <li><strong>Bold</strong>, <strong>Italic</strong>, <strong>Underline</strong> — standard text formatting</li>
        <li><strong>Font size</strong> — Small, Medium, or Large</li>
        <li><strong>Bullet lists</strong> — toggle bulleted list formatting</li>
      </ul>
      <p>Click outside the note to exit edit mode.</p>

      <h2>Note color</h2>
      <p>
        Select a note and click the <strong>Note color</strong> button at its top right corner. Pick one of the swatches
        or choose a color of your own.
      </p>

      <h2>Indentation</h2>
      <p>
        While editing, press <strong>Tab</strong> to indent a line and <strong>Shift+Tab</strong> to outdent. This works
        with both plain text and bullet lists.
      </p>

      <h2>Resizing</h2>
      <p>
        Select a note (single click) and drag the corner or edge handles to resize it. The text content reflows to fit
        the new dimensions.
      </p>

      <h2>Layering</h2>
      <p>
        Right-click a note to change what it sits in front of: <strong>Bring to Front</strong>,{" "}
        <strong>Bring Forward</strong>, <strong>Send Backward</strong> or <strong>Send to Back</strong>. A
        note sent to the back sits behind the cables. With several notes selected, the choice applies to all
        of them. An item is greyed out when it would change nothing.
      </p>

      <h2>Deleting</h2>
      <p>
        Select the note and press <strong>Delete</strong> or <strong>Backspace</strong>, or right-click it and choose{" "}
        <strong>Delete Note</strong>. With several notes selected, the menu deletes all of them.
      </p>

      <h2>Images</h2>
      <p>
        Put a floorplan, an LED wall layout or any other picture or PDF page behind your schematic. Choose{" "}
        <strong>Insert → Add Image or PDF...</strong>, or drag a file from your computer onto the canvas. PNG,
        JPG, WebP, SVG and PDF files work. If a PDF has several pages, you pick the one to add. Big pictures are scaled down so the schematic stays easy to save.
      </p>
      <ul>
        <li>Drag it to move it, or select it and drag a corner to resize it. It keeps its proportions</li>
        <li>
          Right-click it for <strong>Opacity</strong>, to fade a floorplan so the schematic stands out, and{" "}
          <strong>Lock Image</strong>, so you can select and drag over it freely. Right-click a locked image to
          unlock it
        </li>
        <li>
          Images sit behind every device and cable, and cables route straight over them. One that fits inside a
          room belongs to that room and moves with it. A bigger one, like a floorplan, sits behind the rooms
        </li>
        <li>Images show in prints and in PDF, PNG and SVG exports, but not in DXF</li>
      </ul>
      <p>
        Pictures are saved inside the schematic file and its cloud copy. A cloud schematic can be up to 10 MB, which
        is room for about four large pictures.
      </p>

      <h2>Annotation shapes</h2>
      <p>
        In addition to text notes, you can place shapes on the canvas. The <strong>Insert</strong> menu has
        five: <strong>Add Rectangle</strong>, <strong>Add Ellipse</strong>, <strong>Add Circle</strong>,{" "}
        <strong>Add Diamond</strong> and <strong>Add Triangle</strong>.
      </p>
      <ul>
        <li>
          <strong>Double-click</strong> a shape to open its properties: <strong>label</strong>,{" "}
          <strong>font size</strong>, <strong>shape</strong>, <strong>size</strong>,{" "}
          <strong>fill color</strong> with its opacity, and <strong>border color</strong>
        </li>
        <li>
          Resize by dragging the corner or edge handles, or type an exact <strong>Width</strong> and{" "}
          <strong>Height</strong> in the properties. Sizes are in canvas pixels: one grid square is 16 px,
          and 96 px prints as 1 inch at 100% scale. The top left corner stays where it is
        </li>
        <li>Delete with <strong>Delete</strong> or <strong>Backspace</strong></li>
      </ul>
    </>
  );
}
