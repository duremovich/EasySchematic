import { useSchematicStore } from "../store";
import { updatePlacedPrompt } from "../templateMerge";
import { keptPortsMessage } from "../templateSync";
import { rackClashMessage } from "../rackLink";
import ConfirmDialog from "./ConfirmDialog";

/** "Update the ones on this schematic too?" — asked after an import replaced devices in the
 *  library that the open schematic uses. */
export default function UpdatePlacedDialog() {
  const pending = useSchematicStore((s) =>
    s.pendingPlacedUpdate?.docSeq === s.docSeq ? s.pendingPlacedUpdate : null);
  const confirm = useSchematicStore((s) => s.confirmPlacedUpdate);
  const dismiss = useSchematicStore((s) => s.dismissPlacedUpdate);
  const addToast = useSchematicStore((s) => s.addToast);

  if (!pending) return null;
  return (
    // Over the Import Devices dialog, which stays open while it submits.
    <div className="relative z-[10000]">
      <ConfirmDialog
        {...updatePlacedPrompt(pending.count)}
        confirmLabel="Update"
        cancelLabel="Leave as they are"
        initialFocus="cancel"
        onConfirm={() => {
          const { updated, kept, rackClashes, toReview } = confirm();
          if (updated > 0) addToast(`Updated ${updated} device${updated === 1 ? "" : "s"} on this schematic`, "success");
          if (toReview > 0) {
            addToast(
              `${toReview === 1 ? "1 device was" : `${toReview} devices were`} on an older version, so some old details were kept. Open the device to review the rest of the update.`,
              "info", 12000,
            );
          }
          const keptMessage = keptPortsMessage(kept);
          if (keptMessage) addToast(keptMessage, "info", 8000);
          const clashMessage = rackClashMessage(rackClashes);
          if (clashMessage) addToast(clashMessage, "info", 12000);
        }}
        onCancel={dismiss}
      />
    </div>
  );
}
