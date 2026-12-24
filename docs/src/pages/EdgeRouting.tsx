export default function EdgeRoutingPage() {
  return (
    <>
      <h1>Connection Routing</h1>

      <h2>Smart routing</h2>
      <p>
        EasySchematic uses an <strong>A* pathfinding algorithm</strong> to route connections around
        devices. Instead of simple straight lines or basic smooth-step paths, connections find intelligent paths that:
      </p>
      <ul>
        <li><strong>Avoid overlapping</strong> with devices</li>
        <li><strong>Nest parallel connections</strong> when multiple connections run between the same pair of devices</li>
        <li><strong>Minimize crossings</strong> with other connections</li>
        <li>
          <strong>Use orthogonal paths</strong> (horizontal and vertical segments only) for a clean, professional look
        </li>
      </ul>

      <h2>How it works</h2>
      <ol>
        <li>
          <strong>Obstacle map</strong> — All devices are converted into rectangular obstacle zones with padding
          for port stubs
        </li>
        <li>
          <strong>A* pathfinding</strong> — Each connection runs A* from its source port to its target port, avoiding
          obstacles
        </li>
        <li>
          <strong>Parallel connection nesting</strong> — Connections sharing endpoints are grouped and offset so they nest
          without overlapping
        </li>
        <li>
          <strong>Iterative refinement</strong> — Routes are computed centrally so all connections are aware of each other
        </li>
      </ol>

      <h3>Routing priorities</h3>
      <p>The algorithm optimizes for these aesthetics (in order):</p>
      <ol>
        <li>No connection-through-device collisions</li>
        <li>Minimal total path length</li>
        <li>Minimal number of turns</li>
        <li>Parallel connections nest cleanly (outermost connection has the widest span)</li>
        <li>Consistent horizontal flow (left-to-right preference)</li>
      </ol>

      <h2>Manual routing</h2>
      <p>
        Sometimes the auto-router doesn't produce the exact path you want. You can override
        routing on any connection by adding <strong>manual waypoints</strong> — points that the
        connection must pass through.
      </p>

      <h3>Adding a waypoint</h3>
      <ol>
        <li><strong>Right-click</strong> on any connection to open the context menu</li>
        <li>Select <strong>Add Handle</strong></li>
        <li>A waypoint appears on the connection at the click position</li>
      </ol>
      <p>
        As a reminder, selecting a connection that has no waypoints yet shows a{" "}
        <strong>"Right-click cable to add a path handle"</strong> hint at its midpoint.
      </p>
      <p>
        The connection is re-routed using A* pathfinding between each pair of waypoints,
        so it still avoids devices and maintains smooth orthogonal turns — it just passes
        through your chosen points along the way.
      </p>

      <h3>Moving waypoints</h3>
      <p>
        Click the connection to select it, then <strong>drag any waypoint</strong> to reposition it.
        Waypoints snap to the 16 px grid (the same grid devices snap to), so connections align
        cleanly with ports.
      </p>
      <p>
        Handles stay where you put them. They are saved with the schematic, and they don{"'"}t follow when
        you drag a device or a room on its own, so check hand-routed cables after moving things around.
      </p>

      <h3>Removing waypoints</h3>
      <p>
        Right-click near an existing waypoint and select <strong>Remove Handle</strong> to delete it.
        The connection re-routes automatically around the remaining waypoints (or fully
        auto-routes if no waypoints remain).
      </p>

      <h3>Resetting to auto-routing</h3>
      <p>
        Right-click a manually-routed connection and select <strong>Reset Route</strong> to remove
        all waypoints and return the connection to fully automatic routing. To clear every hand-made
        route on the schematic at once, use <strong>Edit → Reset All Routes</strong>.
      </p>

      <h3>Handles on a bundle</h3>
      <p>
        Connections in a <a href="/connections">bundle</a> share one trunk, and handles on the trunk move all
        of them together:
      </p>
      <ul>
        <li>
          Right-click the trunk and choose <strong>Add Handle to Bundle</strong>, then drag the handle to
          shape the whole bundle
        </li>
        <li>
          Right-click near a trunk handle and choose <strong>Remove Handle</strong> to delete it, or{" "}
          <strong>Reset Bundle Route</strong> to clear them all
        </li>
        <li>
          Right-click one connection where it has split away from the trunk and choose{" "}
          <strong>Add Handle</strong> to shape that connection only
        </li>
      </ul>

      <h3>How manual routing interacts with auto-routing</h3>
      <ul>
        <li>
          <strong>Manual connections route first</strong> — they get priority over auto-routed
          connections when claiming corridors
        </li>
        <li>
          <strong>Other connections yield</strong> — auto-routed connections see the manual
          connection's path and route around it
        </li>
        <li>
          <strong>A* still works</strong> — each leg between waypoints uses full A* pathfinding
          with obstacle avoidance, just constrained to pass through your waypoints
        </li>
        <li>
          <strong>Undo/redo</strong> — all waypoint operations are undoable with Ctrl+Z
        </li>
      </ul>

      <h2>Auto-route toggle</h2>
      <p>
        A status chip in the <strong>top-right corner</strong> of the canvas shows the current routing
        mode. Click the chip to toggle between auto-route on and off.
      </p>
      <ul>
        <li>
          <strong>On</strong> (default) — connections use A* pathfinding to route around devices
        </li>
        <li>
          <strong>Off</strong> — connections use simple direct paths, useful for{" "}
          <strong>large schematics</strong> where A* routing causes lag
        </li>
      </ul>
      <p>
        The toggle state is saved with your schematic. When auto-route is off, you can still add
        manual waypoints to individual connections. Switching it off and on again keeps the handles you
        placed.
      </p>

      <h2>Performance</h2>
      <p>
        Routes are recomputed when devices move or connections change, but <strong>frozen during drag</strong> for
        smooth interaction. A small delay after drag-stop lets the canvas measure port positions before routing
        kicks in.
      </p>

      <h2>Debug mode</h2>
      <p>
        Press <strong>Ctrl+B</strong> to toggle debug connection overlay, which shows connection IDs and routing metadata at
        both endpoints of each connection.
      </p>
    </>
  );
}
