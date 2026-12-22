export default function AiAssistantPage() {
  return (
    <>
      <h1>AI Assistant (MCP)</h1>

      <p>
        EasySchematic can connect to an AI assistant (such as Claude) so it can{" "}
        <strong>read and edit your schematic live</strong> — searching the device
        library, adding devices, setting device properties, and making
        connections, with the results appearing on your canvas as it works. This
        is an early <strong>Beta</strong> and is turned off by default.
      </p>

      <div
        className="border-l-4 border-blue-400 bg-blue-50 p-4 rounded-r my-4"
        role="note"
      >
        <strong>How it works:</strong> a small program called the{" "}
        <em>MCP server</em> runs on your own computer. The assistant talks to that
        server, and the server talks to your open EasySchematic tab over a
        connection that stays on your machine (<code>127.0.0.1</code> only). Your
        drawing is reachable only while you turn the setting on, and only after
        both sides prove they share the same <strong>pairing token</strong>.
      </div>

      <h2>1. Start the MCP server</h2>

      <p>
        The server lives in the <code>mcp-server</code> folder of the project. Build
        it once, then run it:
      </p>

      <pre>
        <code>{`cd mcp-server
npm install
npm run build

node dist/index.js`}</code>
      </pre>

      <p>
        On startup it prints a <strong>pairing token</strong> and the port it is
        listening on (default <code>8765</code>).
      </p>

      <p>
        Some assistants (Claude desktop, for example) start the server more than
        once, and several Claude Code sessions each start their own. That's fine:
        the first copy holds the port and hosts the editor connection, and the
        others pass their requests through it — as long as they all use the same
        pairing token. Without one, each copy makes up its own, so set{" "}
        <code>EASYSCHEMATIC_MCP_TOKEN</code> to a fixed value of your choosing in the
        assistant's MCP configuration (see step 3), and paste that value into
        EasySchematic once.
      </p>
      <ul>
        <li>
          If the copy holding the port exits, another copy takes the port over,
          prints the token again, and the editor reconnects by itself.
        </li>
        <li>
          If the port is held by something it can't pass requests through (a copy
          with a different token, an older version of the server, or another
          program), the assistant gets an error naming the port and the reason,
          not <em>“No EasySchematic app is connected”</em>. That copy keeps
          retrying in the background.
        </li>
        <li>
          Each copy exits when the assistant that started it closes, so none are
          left running behind.
        </li>
      </ul>

      <h2>2. Turn it on in EasySchematic</h2>

      <ol>
        <li>
          Open <strong>Preferences → AI (Beta)</strong>.
        </li>
        <li>Paste the <strong>pairing token</strong> the server printed.</li>
        <li>
          Make sure the <strong>port</strong> matches the server (default 8765).
        </li>
        <li>
          Turn on <strong>“Let Claude read &amp; edit this schematic.”</strong> The
          status should change to <em>Connected</em>.
        </li>
      </ol>

      <p>
        Only one tab is connected at a time — the most recent tab where you turn
        the setting on takes over, and any earlier tab says another tab took the AI connection. Click in
        that window to take it back.
      </p>

      <p>
        If the status shows something else, here is what to do:
      </p>
      <ul>
        <li>
          <em>“Reconnecting…”</em> that never turns into <em>Connected</em> — the
          server isn't running, or it doesn't allow the address you open
          EasySchematic at (<code>EASYSCHEMATIC_MCP_ORIGINS</code>, step 3).
        </li>
        <li>
          <em>“Pairing failed”</em> — the token in Preferences doesn't match the
          one the server printed. Copy it again. If it already matches, another
          program may be using the port. The port in Preferences must be the
          server's own port; forwarding one port to another isn't supported.
        </li>
        <li>
          <em>“Your EasySchematic MCP server is older than this editor”</em> —
          pull the latest EasySchematic, run <code>npm run build</code> in{" "}
          <code>mcp-server</code>, and restart your assistant. The editor tries again
          every 30 seconds, or as soon as you click back into its window.
        </li>
        <li>
          <em>“Your EasySchematic MCP server is newer than this editor”</em> —
          reload the EasySchematic tab. If that doesn't help, the site hasn't been
          updated yet, so use a server from the same release as the site.
        </li>
        <li>
          <em>“needs a secure page”</em> — the connection only works when
          EasySchematic is opened over <code>https</code> or on{" "}
          <code>localhost</code>. A self-hosted copy on a plain{" "}
          <code>http</code> address needs to go behind https.
        </li>
      </ul>

      <h2>3. Register the server with your assistant</h2>

      <p>
        Point your assistant's MCP configuration at the server. With Claude Code,
        for example:
      </p>

      <pre>
        <code>{`claude mcp add easyschematic --env EASYSCHEMATIC_MCP_ORIGINS=https://easyschematic.live -- node /absolute/path/to/EasySchematic/mcp-server/dist/index.js`}</code>
      </pre>

      <p>
        <code>EASYSCHEMATIC_MCP_ORIGINS</code> is the address you open EasySchematic
        at. By default the server only accepts an editor running on{" "}
        <code>localhost</code>, so without this setting easyschematic.live can't
        connect. To allow more than one address, separate them with commas, for
        example{" "}
        <code>https://easyschematic.live,https://beta.easyschematic.live</code>.
      </p>

      <p>
        To give every copy the same pairing token (see above), pass it the same
        way. Keep the name <code>easyschematic</code> before the first{" "}
        <code>--env</code>, or the command fails:
      </p>

      <pre>
        <code>{`claude mcp add easyschematic --env EASYSCHEMATIC_MCP_ORIGINS=https://easyschematic.live --env EASYSCHEMATIC_MCP_TOKEN=pick-a-long-random-string -- node /absolute/path/to/EasySchematic/mcp-server/dist/index.js`}</code>
      </pre>

      <p>
        Then you can ask things like <em>“search for a 4K display, add it, and
        connect the laptop's HDMI output to it.”</em>
      </p>

      <h2>What it can do in Beta</h2>

      <p>The assistant has a core set of tools:</p>

      <ul>
        <li>
          <strong>Read</strong> — view the schematic (its devices, connections,
          rooms and notes), list devices, inspect one device, and search the device
          library.
        </li>
        <li>
          <strong>Add a device</strong> from a library template.
        </li>
        <li>
          <strong>Set device properties</strong> — a safe set such as label,
          short name, manufacturer, model number, note, serial number, unit cost,
          and power figures. Structural fields (ports, slots) are not editable yet
          and are refused.
        </li>
        <li>
          <strong>Connect two devices</strong>. For two-sided ports the assistant
          specifies a face — bidirectional ports use <code>in</code>/<code>out</code>,
          passthrough ports use <code>rear</code>/<code>front</code>. Every
          connection is validated before it is made, and a refused one comes back
          with the reason (two outputs, a port that's already connected, and so
          on). A connection that puts a second port of an exclusive group in use is
          still made, but comes back with a warning, and the device details show
          each port's exclusive group.
        </li>
        <li>
          <strong>Move a device</strong> to a new position. The device stays in its
          current room or rack — this does not move it into or out of one.
        </li>
        <li>
          <strong>Create a room</strong> — a labelled container devices can sit
          inside. Size is optional (defaults to 400×300). Any devices already inside
          the new room's outline are pulled into it.
        </li>
        <li>
          <strong>Place a device in a room.</strong> The position is given relative
          to the room's top-left corner. If the spot is outside the room the request
          is refused and nothing changes, so a device is never reported as placed
          when it isn't. To nudge a device that is already in a room, use move a
          device instead.
        </li>
        <li>
          <strong>Add, edit, and delete notes</strong> — text note cards placed on
          the canvas to annotate or explain the schematic. The text is shown literally
          and line breaks are kept. Existing notes show up when the assistant reads the
          schematic, so it can rewrite a note's text or remove it. Editing replaces the
          whole note, so a note you formatted in the editor (bold, lists) becomes plain
          text when the assistant rewrites it.
        </li>
        <li>
          <strong>Remove a single connection.</strong> Stubbed connections can't be
          removed this way yet — delete one of their devices, or remove them in the
          editor. Removing a connection that runs through a hidden adapter removes
          the whole run, adapter included, just as deleting it on the canvas does.
        </li>
        <li>
          <strong>Set connection details</strong> — cable ID, labels, cable length, and
          whether the label or cable ID is hidden, on one connection or many. On a stubbed
          connection the change applies to the whole connection. A cable ID can be changed
          but not cleared.
        </li>
        <li>
          <strong>Set the cable ID format, or renumber every cable</strong> — the same as{" "}
          <strong>Preferences → Cable IDs</strong>. A new format only applies to new
          connections. Renumbering changes every cable ID, so printed labels stop matching;
          the assistant is told to check with you first, and one undo reverses it.
        </li>
        <li>
          <strong>Stub connections</strong> — replace long runs with a stub tag at each
          end, the same as <strong>Stub Connection</strong> in the editor.
        </li>
        <li>
          <strong>Take a screenshot</strong> of the whole schematic, what's on your screen,
          or chosen rooms and devices, so the assistant can check the drawing. If you're on
          another page, it shows the schematic for a moment and then goes back.
        </li>
        <li>
          <strong>Delete a device.</strong>
        </li>
        <li>
          <strong>Fill a modular chassis</strong> — for a device with slots, the
          assistant can see its slots (via the device details), list the expansion
          cards that fit a slot, install a card into an empty slot, and remove a card
          to empty a slot. A card is only installed when its slot family matches the
          slot's, and installing never silently replaces a card already in a slot.
          (Defining new slots is still done in the editor.)
        </li>
        <li>
          <strong>Build a rack elevation</strong> — the assistant can see your rack
          elevations, create a rack (it makes a rack-elevation page if you don't have
          one), mount a device into a rack at a given U position (front or rear), and
          remove a device from a rack. It won't stack two devices in the same space,
          place a device that's already in another rack, or use the rear of a 2-post
          frame. Full- and half-rack gear is placed automatically from each device's
          physical size; very small gear that needs a shelf is dropped onto a shelf the
          assistant adds for it, and removing that device later clears the shelf too —
          unless you've made the shelf your own (renamed, resized, moved it, or put
          another device on it), in which case the assistant leaves it alone. Removing
          the device any other way (deleting it, or unracking it in the editor) keeps the
          empty shelf, just as the editor always has. Other rack accessories like blanking
          panels are still added in the editor.
        </li>
        <li>
          <strong>Work in batches</strong> — add many devices, make many
          connections, install many chassis cards, or mount many devices into racks,
          each in a single request. Each item is handled on its own: if one fails, the
          rest still go through, and the assistant gets back a per-item list of what
          succeeded and what didn't. Items are applied in order, so an earlier one can
          affect a later one (for example, filling a slot or a rack position the next
          item wanted). Undo works just like doing each action one at a time (so a
          batch takes a few presses of undo to fully reverse, not one). The exceptions are
          setting connection details and stubbing connections, where one undo reverses the
          whole batch.
        </li>
      </ul>

      <h3>Locked rooms</h3>

      <p>
        A <strong>locked room</strong> tells the assistant to leave it alone. It can look
        at the room and take screenshots of it, but it can't change the room, anything in
        it, or a connection with an end in it, and it can't add anything there. That also
        rules out deleting a device elsewhere if one of its connections runs into a locked
        room, and renumbering every cable while any of them does. Rack elevations are
        separate, so it can still rack a device from a locked room.
        Automatic numbering still covers every device with the same name, so adding a second
        Camera anywhere can turn a locked room's Camera into Camera 1 or 2, as it does when
        you add one yourself.
      </p>

      <p>
        The rooms in the starting schematic are locked. To let the assistant work in a
        room, <strong>right-click</strong> it and choose <strong>Unlock Room</strong>. To
        let it work in all of them, turn on{" "}
        <strong>Let the assistant change locked rooms</strong> in{" "}
        <strong>Preferences → AI (Beta)</strong>. The assistant can then also lock and
        unlock rooms for you. The setting is off to begin with, is saved in your browser
        rather than in the schematic, and the assistant can't turn it on itself.
      </p>

      <div
        className="border-l-4 border-amber-400 bg-amber-50 p-4 rounded-r my-4"
        role="note"
      >
        <strong>Security:</strong> the connection never leaves your computer, is
        off until you enable it, and requires the pairing token. The token is
        never sent over the connection: the editor and the server each prove they
        have it, and the server goes first. So the editor never hands the token
        to, or takes instructions from, a program that can't prove it has it, and
        tells it nothing about you or your schematic. If you set your own token,
        make it long and random (EasySchematic warns under its status if it's
        short). The server
        only accepts an editor on <code>localhost</code> or at an address listed in{" "}
        <code>EASYSCHEMATIC_MCP_ORIGINS</code> (see step 3), so add your own address
        there if you self-host.
      </div>
    </>
  );
}
