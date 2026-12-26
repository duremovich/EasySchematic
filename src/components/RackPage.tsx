import { useSchematicStore } from "../store";
import RackRenderer from "./RackRenderer";
import RackSidebar from "./RackSidebar";

export default function RackPage({ pageId }: { pageId: string }) {
  const pages = useSchematicStore((s) => s.pages);

  const page = pages.find((p) => p.id === pageId);
  if (!page || page.type !== "rack-elevation") return null;

  return (
    <div className="flex flex-1 overflow-hidden">
      <RackSidebar page={page} />
      <RackRenderer page={page} />
    </div>
  );
}
