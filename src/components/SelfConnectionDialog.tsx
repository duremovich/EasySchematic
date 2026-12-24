import { useSchematicStore } from "../store";
import type { DeviceData } from "../types";
import { useDisplayLabel } from "../labelCaseUtils";
import ConfirmDialog from "./ConfirmDialog";

/** "Connect <device> to itself?" — asked before a drawn or re-routed connection loops a
 *  device back to one of its own ports (#380). Loopbacks are sometimes deliberate (a
 *  test loop), so this asks rather than refuses. */
export default function SelfConnectionDialog() {
  const pending = useSchematicStore((s) => s.pendingSelfConnection);
  const label = useSchematicStore((s) => {
    const id = s.pendingSelfConnection?.connection.source;
    return id ? (s.nodes.find((n) => n.id === id)?.data as DeviceData | undefined)?.label : undefined;
  });
  const confirm = useSchematicStore((s) => s.confirmSelfConnection);
  const dismiss = useSchematicStore((s) => s.dismissSelfConnection);
  const displayLabel = useDisplayLabel();

  if (!pending) return null;
  const device = displayLabel(label) || "this device";
  return (
    <ConfirmDialog
      title={`Connect ${device} to itself?`}
      message={`Both ends of this connection are on ${device}. That's right for a loopback or test loop, but usually means the wrong port was picked.`}
      confirmLabel="Connect"
      initialFocus="cancel"
      onConfirm={confirm}
      onCancel={dismiss}
    />
  );
}
