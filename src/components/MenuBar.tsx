import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactFlowInstance } from "@xyflow/react";
import { useSchematicStore } from "../store";
import { activeCanvasElement, addToActiveView, onWholeSchematic, useActiveFlow, usePanes } from "../paneStore";
import { exportImage } from "../exportUtils";
import { exportDxf } from "../dxfExport";
import { exportPdf } from "../pdfExport";
import { runPicker } from "../filePicker";
import { prepareOpen, saveToCloud, saveToFile } from "../documentSaves";
import { exportTemplatesToFile, readTemplateArchive } from "../templateExport";
import { importSummary, replacePrompt, type TemplateImportCounts } from "../templateMerge";
import ConfirmDialog from "./ConfirmDialog";
import { userTypeLibrary } from "../userTypes";
import { isEmptyTypeDefs } from "../customTypes/model";
import { loadSchematicTemplate } from "../templateApi";
import { getPaperSize } from "../printConfig";
import type { SchematicFile, SchematicNode, AnnotationData } from "../types";
import ReportsDialog, { type ReportsTab } from "./ReportsDialog";
import TitleBlockDialog from "./TitleBlockDialog";
import AboutDialog from "./AboutDialog";
import PreferencesDialog from "./PreferencesDialog";
import RoomDistancesDialog from "./RoomDistancesDialog";
import AlignmentMenu from "./AlignmentMenu";
import UserMenuButton from "./UserMenuButton";
import SchematicBrowser from "./SchematicBrowser";
import LoginDialog from "./LoginDialog";
import { checkSession } from "../templateApi";
import ViewOptionsPanel from "./ViewOptionsPanel";
import ShowInfoPanel from "./ShowInfoPanel";
import CsvImportWizard from "./CsvImportWizard";
import SignalColorPanel from "./SignalColorPanel";
import { useTheme } from "../hooks/useTheme";
import { canvasImagesLoaded } from "../canvasImages";
import { insertImageFiles } from "../insertImage";
import { toggleSignalFlow, useSignalFlowView } from "../signalFlowView";

// ─── Menu data types ─────────────────────────────────────────────

interface MenuItemDef {
  type: "item";
  label: string;
  shortcut?: string;
  checked?: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
}

interface MenuSeparatorDef {
  type: "separator";
}

type MenuEntry = MenuItemDef | MenuSeparatorDef;

// ─── Sub-components ──────────────────────────────────────────────

function MenuSeparator() {
  return <div className="h-px bg-[var(--color-border)] my-1" />;
}

function MenuItem({
  label,
  shortcut,
  checked,
  disabled,
  title,
  onClick,
}: {
  label: string;
  shortcut?: string;
  checked?: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      title={title}
      className="flex items-center w-full px-2 py-1.5 text-xs rounded hover:bg-[var(--color-surface-hover)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer text-left gap-2"
    >
      <span className="w-4 text-center shrink-0 text-[10px]">
        {checked != null ? (checked ? "✓" : "") : ""}
      </span>
      <span className="flex-1 text-[var(--color-text)]">{label}</span>
      {shortcut && (
        <span className="text-[var(--color-text-muted)] text-[10px] ml-4 whitespace-nowrap">
          {shortcut}
        </span>
      )}
    </button>
  );
}

/** A parsed object is an importable schematic only if it's an object carrying a `nodes`
 *  array. Guards every import path so junk/non-schematic JSON is rejected with a clear
 *  alert instead of being silently loaded as an empty schematic that wipes the canvas. (#176) */
function looksLikeSchematic(data: unknown): data is SchematicFile {
  return !!data && typeof data === "object" && Array.isArray((data as SchematicFile).nodes);
}

function MenuDropdown({ items, onClose }: { items: MenuEntry[]; onClose: () => void }) {
  return (
    <div className="absolute top-full left-0 mt-0.5 min-w-[220px] bg-white border border-[var(--color-border)] rounded-lg shadow-lg p-1 z-50">
      {items.map((entry, i) => {
        if (entry.type === "separator") return <MenuSeparator key={i} />;
        return (
          <MenuItem
            key={i}
            label={entry.label}
            shortcut={entry.shortcut}
            checked={entry.checked}
            disabled={entry.disabled}
            title={entry.title}
            onClick={() => {
              entry.onClick();
              onClose();
            }}
          />
        );
      })}
    </div>
  );
}

// ─── Main MenuBar ────────────────────────────────────────────────

/** Where a menu places a new item: mid-window, or mid-pane when there are several. */
function canvasCenter(flow: ReactFlowInstance): { x: number; y: number } {
  const box = usePanes.getState().panes.length > 1 ? activeCanvasElement()?.getBoundingClientRect() : null;
  return flow.screenToFlowPosition(
    box
      ? { x: box.left + box.width / 2, y: box.top + box.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 },
  );
}

export default function MenuBar() {
  const {
    schematicName,
    setSchematicName,
    exportToJSON,
    importFromJSON,
    newSchematic,
    undo,
    redo,
  } = useSchematicStore();

  const printView = useSchematicStore((s) => s.printView);
  const showOwnedGearPane = useSchematicStore((s) => s.showOwnedGearPane);
  const undoSize = useSchematicStore((s) => s.undoSize);
  const redoSize = useSchematicStore((s) => s.redoSize);

  const reactFlowInstance = useActiveFlow();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const archiveInputRef = useRef<HTMLInputElement>(null);
  /** An archive waiting for "replace or keep mine?". */
  const [archiveToImport, setArchiveToImport] = useState<(Awaited<ReturnType<typeof readTemplateArchive>> & { counts: TemplateImportCounts }) | null>(null);
  const menuBarRef = useRef<HTMLDivElement>(null);

  const { isDark, toggle: toggleTheme } = useTheme();

  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openSection, setOpenSection] = useState<string | null>(null);
  const [activeMobilePanel, setActiveMobilePanel] = useState<string | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [nameValue, setNameValue] = useState(schematicName);
  const [reportsTab, setReportsTab] = useState<ReportsTab | null>(null);
  const [showTitleBlockDialog, setShowTitleBlockDialog] = useState(false);
  const [showAboutDialog, setShowAboutDialog] = useState(false);
  const [showPreferences, setShowPreferences] = useState(false);
  const [showRoomDistances, setShowRoomDistances] = useState(false);
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [showSchematicBrowser, setShowSchematicBrowser] = useState(false);
  const [showCloudLogin, setShowCloudLogin] = useState(false);
  // Which schematic (by docSeq) a Save to Cloud is running for.
  const [cloudSavingDoc, setCloudSavingDoc] = useState<number | null>(null);
  const cloudSaving = useSchematicStore((s) => s.docSeq === cloudSavingDoc);
  const [isLoggedIn, setIsLoggedIn] = useState(false);

  // Check login state on mount
  useEffect(() => {
    checkSession().then((u) => setIsLoggedIn(!!u));
  }, []);

  // Other views (e.g. the Patch Bay page) open the Reports dialog on a specific tab
  // via this event — the dialog's open state lives here.
  useEffect(() => {
    const open = (e: Event) => setReportsTab(((e as CustomEvent).detail as ReportsTab) ?? "cableSchedule");
    window.addEventListener("easyschematic:open-reports", open);
    return () => window.removeEventListener("easyschematic:open-reports", open);
  }, []);

  const cloudSchematicId = useSchematicStore((s) => s.cloudSchematicId);
  const cloudSavedAt = useSchematicStore((s) => s.cloudSavedAt);
  const fileHandle = useSchematicStore((s) => s.fileHandle);
  const isOnline = useSchematicStore((s) => s.isOnline);

  // Keep nameValue in sync when schematicName changes externally
  useEffect(() => {
    if (!editingName) setNameValue(schematicName);
  }, [schematicName, editingName]);

  // Close menu on outside click or Escape
  useEffect(() => {
    if (!openMenu) return;
    const handleClick = (e: MouseEvent) => {
      if (menuBarRef.current && !menuBarRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [openMenu]);

  // Close mobile menu/panel on Escape + lock body scroll
  useEffect(() => {
    if (!mobileMenuOpen && !activeMobilePanel) return;
    document.body.style.overflow = "hidden";
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileMenuOpen(false);
        setActiveMobilePanel(null);
      }
    };
    document.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.overflow = "";
      document.removeEventListener("keydown", handleKey);
    };
  }, [mobileMenuOpen, activeMobilePanel]);

  // ─── File actions ──────────────────────────────────────

  // Legacy download fallback (always triggers browser download)
  const downloadFile = useCallback(async () => {
    await canvasImagesLoaded(); // or the file would lack them
    const data = exportToJSON();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json; charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${data.name.replace(/[^a-zA-Z0-9-_ ]/g, "")}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [exportToJSON]);

  // Show the native file picker and return the chosen handle, or null when there is none to
  // write to. A blocked picker downloads a copy instead (#492). The remembered file and any
  // cloud link stay as they were: a download gives us nothing to save to next time.
  const pickFileHandle = useCallback(async (): Promise<FileSystemFileHandle | null> => {
    const store = useSchematicStore.getState();
    const picked = await runPicker(() => window.showSaveFilePicker({
      suggestedName: `${store.schematicName.replace(/[^a-zA-Z0-9-_ ]/g, "")}.json`,
      types: [{ description: "EasySchematic files", accept: { "application/json": [".json"] } }],
    }));
    if (picked.status === "picked") return picked.value;
    if (picked.status === "blocked") {
      void downloadFile();
      const stillSavesTo = store.fileHandle ? ` Ctrl+S still saves to ${store.fileHandle.name}.` : "";
      store.addToast(`Your browser blocked the save window, so a copy was sent to your downloads instead.${stillSavesTo}`, "info", 8000);
    }
    return null;
  }, [downloadFile]);

  // Save: reuse existing handle/cloud, or prompt for first save
  const handleSave = useCallback(async () => {
    const store = useSchematicStore.getState();

    // Cloud-backed schematic: update cloud (local file handle still used if present)
    if (store.cloudSchematicId && store.isOnline) {
      void saveToCloud();
    }

    // Has a local file handle: silently overwrite
    if (store.fileHandle) {
      if (await saveToFile(store.fileHandle)) return;
      // Handle went stale (file moved/deleted) — fall through to picker
      store.setFileHandle(null);
    }

    // If cloud-backed but no local handle, cloud save is enough
    if (store.cloudSchematicId) return;

    // No handle, no cloud — first save. Use File System Access API if available.
    if ("showSaveFilePicker" in window) {
      const handle = await pickFileHandle();
      if (!handle) return;
      // Switch the session to the chosen file (handle + name + tab title). (#174)
      store.adoptLocalFile(handle);
      await saveToFile(handle);
    } else {
      downloadFile();
    }
  }, [downloadFile, pickFileHandle]);

  // Save As: always show picker, optionally switch from cloud to local
  const handleSaveAs = useCallback(async () => {
    if ("showSaveFilePicker" in window) {
      const handle = await pickFileHandle();
      if (!handle) return;
      const store = useSchematicStore.getState();
      // Switch the editing session to the new file: adopt the handle, rename to
      // match it, and detach from cloud (user chose a local destination). This
      // makes subsequent Ctrl+S saves and the window title follow the new file. (#174)
      store.adoptLocalFile(handle);
      await saveToFile(handle);
    } else {
      downloadFile();
    }
  }, [pickFileHandle, downloadFile]);

  const handleOpen = useCallback(async () => {
    if ("showOpenFilePicker" in window) {
      const opening = prepareOpen();
      const picked = await runPicker(() => window.showOpenFilePicker({
        types: [{ description: "EasySchematic files", accept: { "application/json": [".json"] } }],
        multiple: false,
      }));
      if (picked.status === "cancelled") return;
      if (picked.status === "blocked") {
        // The plain file chooser still works where the picker doesn't (#492).
        fileInputRef.current?.click();
        useSchematicStore.getState().addToast("Your browser blocked the usual open window, so choose your file in the basic one instead.", "info", 8000);
        return;
      }
      const [handle] = picked.value;
      const file = await opening.file(handle);
      if (!file) return;
      if (file.size > 10 * 1024 * 1024) {
        alert("File is too large (max 10 MB). Please use a smaller schematic file.");
        return;
      }
      const text = await file.text();
      // Mirror handleImport: only a JSON-parse failure or a non-schematic shape is
      // "invalid"; a post-load pipeline error goes to console, not an alert. Previously
      // this path swallowed everything silently, so junk files showed no error. (#176)
      let data: SchematicFile;
      try {
        data = JSON.parse(text) as SchematicFile;
      } catch {
        alert("Invalid schematic file.");
        return;
      }
      if (!looksLikeSchematic(data)) {
        alert("Invalid schematic file.");
        return;
      }
      const { docSeq, addToast } = useSchematicStore.getState();
      try {
        importFromJSON(data);
      } catch (err) {
        console.error("Schematic import error (file parsed OK):", err);
      }
      if (useSchematicStore.getState().docSeq === docSeq) {
        // Damaged file: the old schematic is still open, and must not be tied to this one.
        addToast(`${handle.name} is damaged and couldn't be opened. Your current schematic is unchanged.`, "error");
        return;
      }
      // Switch the session to the opened file so future saves and the window
      // title follow it (importFromJSON already reset the handle/cloud state). (#174)
      useSchematicStore.getState().adoptLocalFile(handle);
    } else {
      fileInputRef.current?.click();
    }
  }, [importFromJSON]);

  const handleImport = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.size > 10 * 1024 * 1024) {
        alert("File is too large (max 10 MB). Please use a smaller schematic file.");
        e.target.value = "";
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        // Only a JSON-parse failure means the file is actually invalid. Importing
        // is done separately so a post-load pipeline error (which can fire after
        // the schematic is already on screen) isn't mislabeled "invalid". (#176)
        let data: SchematicFile;
        try {
          data = JSON.parse(reader.result as string) as SchematicFile;
        } catch {
          alert("Invalid schematic file.");
          return;
        }
        // Shape check: reject non-schematic JSON here so it isn't silently loaded as an
        // empty schematic that wipes the canvas. Distinct from a post-load pipeline error,
        // which still goes to console only and isn't mislabeled "invalid". (#176)
        if (!looksLikeSchematic(data)) {
          alert("Invalid schematic file.");
          return;
        }
        try {
          importFromJSON(data);
        } catch (err) {
          console.error("Schematic import error (file parsed OK):", err);
        }
      };
      reader.readAsText(file, "UTF-8");
      e.target.value = "";
    },
    [importFromJSON],
  );

  const handleSaveArchive = useCallback(() => {
    const templates = useSchematicStore.getState().exportCustomTemplates();
    const customTypes = userTypeLibrary();
    if (templates.length === 0 && isEmptyTypeDefs(customTypes)) {
      alert("No custom device templates or custom types to export.");
      return;
    }
    exportTemplatesToFile(templates, customTypes);
  }, []);

  const handleOpenArchive = useCallback(() => {
    archiveInputRef.current?.click();
  }, []);

  const importArchive = useCallback(
    ({ templates, customTypes }: Awaited<ReturnType<typeof readTemplateArchive>>, replace: boolean) => {
      const store = useSchematicStore.getState();
      const counts = store.importCustomTemplates(templates, customTypes, replace);
      const typeCount = (customTypes.signals?.length ?? 0) + (customTypes.connectors?.length ?? 0) + (customTypes.deviceTypes?.length ?? 0);
      const summary = [
        (templates.length > 0 || typeCount === 0) && importSummary(counts, replace),
        typeCount > 0 && `Imported ${typeCount} custom type${typeCount === 1 ? "" : "s"}`,
      ].filter(Boolean).join(". ");
      store.addToast(summary, "success");
    },
    [],
  );

  const handleImportArchive = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const archive = await readTemplateArchive(file);
        const counts = useSchematicStore.getState().previewTemplateImport(archive.templates);
        if (counts.changed > 0) setArchiveToImport({ ...archive, counts });
        else importArchive(archive, false);
      } catch (err) {
        alert(err instanceof Error ? err.message : "Invalid device archive file.");
      }
      e.target.value = "";
    },
    [importArchive],
  );

  const handleCloudSave = useCallback(async () => {
    const store = useSchematicStore.getState();

    if (!navigator.onLine) {
      store.addToast("You're offline. Use File → Save to save a copy to your computer.", "info");
      return;
    }

    // Tied to this schematic, so one opened meanwhile can still be saved.
    const saving = store.docSeq;
    setCloudSavingDoc(saving);
    try {
      const result = await saveToCloud();
      if (result === "saved") setIsLoggedIn(true);
      if (result === "signed-out") setShowCloudLogin(true);
    } finally {
      setCloudSavingDoc((doc) => (doc === saving ? null : doc));
    }
  }, []);

  // Listen for keyboard shortcut events from App.tsx
  useEffect(() => {
    const onSave = () => { handleSave(); };
    const onSaveAs = () => { handleSaveAs(); };
    const onOpen = () => { handleOpen(); };
    window.addEventListener("easyschematic:save", onSave);
    window.addEventListener("easyschematic:save-as", onSaveAs);
    window.addEventListener("easyschematic:open", onOpen);
    return () => {
      window.removeEventListener("easyschematic:save", onSave);
      window.removeEventListener("easyschematic:save-as", onSaveAs);
      window.removeEventListener("easyschematic:open", onOpen);
    };
  }, [handleSave, handleSaveAs, handleOpen]);

  // ─── Export helpers ────────────────────────────────────

  const doExportPng = () => exportImage(reactFlowInstance, { format: "png", pixelRatio: 4 });
  const doExportSvg = () => exportImage(reactFlowInstance, { format: "svg" });
  const doExportDxf = () => onWholeSchematic(() => exportDxf(reactFlowInstance));
  const doExportPdf = () => {
    const state = useSchematicStore.getState();
    const paper = getPaperSize(state.printPaperId, state.printCustomWidthIn, state.printCustomHeightIn);
    void onWholeSchematic(() => exportPdf(
      reactFlowInstance,
      paper,
      state.printOrientation,
      state.printScale,
      state.titleBlock,
      state.titleBlockLayout,
    ));
  };

  const doExportRackPdf = async () => {
    const { exportRackPdf } = await import("../rackPdf");
    const state = useSchematicStore.getState();
    const rackPages = state.pages.filter((p) => p.type === "rack-elevation");
    if (rackPages.length === 0) {
      alert("No rack pages to export. Create a rack page first via the page tabs.");
      return;
    }
    await exportRackPdf({
      pages: state.pages,
      nodes: state.nodes,
      edges: state.edges,
      schematicName: state.schematicName,
      titleBlock: state.titleBlock,
      // The paper picked in the print view, not a hardcoded Letter (#379).
      paper: getPaperSize(state.printPaperId, state.printCustomWidthIn, state.printCustomHeightIn),
      schematicDefaults: { useShortNames: state.useShortNames, wrapDeviceLabels: state.wrapDeviceLabels },
    });
  };

  const doExportPrintSheets = async () => {
    const { runPrintSheetExport } = await import("../printSheetExport");
    await runPrintSheetExport();
  };

  // ─── Name editing ──────────────────────────────────────

  const commitName = () => {
    const trimmed = nameValue.trim();
    if (trimmed) setSchematicName(trimmed);
    else setNameValue(schematicName);
    setEditingName(false);
  };

  // ─── Menu definitions ─────────────────────────────────

  const addAnnotation = useCallback((shape: AnnotationData["shape"]) => {
    const state = useSchematicStore.getState();
    state.pushSnapshot();
    // Place annotation in the center of the current viewport
    const center = canvasCenter(reactFlowInstance);
    const x = center.x - 100;
    const y = center.y - 50;
    const isSquare = shape === "circle" || shape === "diamond";
    const newNode: SchematicNode = {
      id: `annotation-${Date.now()}`,
      type: "annotation",
      position: { x: isSquare ? x + 50 : x, y },
      data: { shape, color: "rgba(59, 130, 246, 0.15)", borderColor: "#3b82f6" } as AnnotationData,
      style: { width: isSquare ? 100 : 200, height: 100 },
    };
    addToActiveView(() => useSchematicStore.setState({ nodes: [...state.nodes, newNode] }));
    state.saveToLocalStorage();
  }, [reactFlowInstance]);

  const addImage = useCallback(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*,application/pdf,.pdf";
    input.multiple = true;
    input.onchange = () => {
      void insertImageFiles([...(input.files ?? [])], canvasCenter(reactFlowInstance));
    };
    input.click();
  }, [reactFlowInstance]);

  const handleNew = useCallback(async () => {
    if (isLoggedIn && isOnline) {
      try {
        const tpl = await loadSchematicTemplate();
        if (tpl) {
          newSchematic(tpl as SchematicFile);
          return;
        }
      } catch { /* fall through to blank */ }
    }
    newSchematic();
  }, [isLoggedIn, isOnline, newSchematic]);

  /** Seed the test fixture (#307). Dev builds only — see src/testSchematic/load.ts. */
  const handleLoadTestSchematic = useCallback(async () => {
    const store = useSchematicStore.getState();
    try {
      const { loadTestSchematic } = await import("../testSchematic/load");
      // False means the overwrite prompt was declined — nothing changed, so no toast.
      if (await loadTestSchematic()) store.addToast("Test schematic loaded", "success", 2000);
    } catch (e) {
      store.addToast(e instanceof Error ? e.message : "Could not load the test schematic", "error");
    }
  }, []);

  const closeMenu = () => setOpenMenu(null);

  const menus: Record<string, MenuEntry[]> = {
    File: [
      { type: "item", label: "New", onClick: handleNew },
      { type: "separator" },
      { type: "item", label: "Save", shortcut: "Ctrl+S", onClick: handleSave },
      { type: "item", label: "Save As...", shortcut: "Ctrl+Shift+S", onClick: handleSaveAs },
      { type: "item", label: "Open...", shortcut: "Ctrl+O", onClick: handleOpen },
      { type: "separator" },
      { type: "item", label: cloudSaving ? "Saving..." : isOnline ? "Save to Cloud" : "Save to Cloud (Offline)", disabled: cloudSaving || !isOnline, onClick: handleCloudSave },
      { type: "item", label: "My Schematics...", disabled: !isLoggedIn, title: isLoggedIn ? undefined : "Must be logged in", onClick: () => setShowSchematicBrowser(true) },
      { type: "separator" },
      { type: "item", label: "Save Device Archive", onClick: handleSaveArchive },
      { type: "item", label: "Import Device Archive...", onClick: handleOpenArchive },
      { type: "item", label: "Import Cable Schedule...", onClick: () => setShowCsvImport(true) },
      { type: "separator" },
      { type: "item", label: "Preferences...", onClick: () => setShowPreferences(true) },
      // Test scaffolding (#307) — dev builds only. Deployed builds seed the same
      // fixture with ?fixture=test, so this never reaches the shipped menu.
      ...(import.meta.env.DEV
        ? ([
            { type: "separator" },
            {
              type: "item",
              label: "Load Test Schematic",
              title: "Replace the current schematic with the seeded test fixture",
              onClick: handleLoadTestSchematic,
            },
          ] as MenuEntry[])
        : []),
    ],
    Edit: [
      { type: "item", label: "Undo", shortcut: "Ctrl+Z", disabled: undoSize === 0, onClick: undo },
      { type: "item", label: "Redo", shortcut: "Ctrl+Shift+Z", disabled: redoSize === 0, onClick: redo },
      { type: "separator" },
      { type: "item", label: "Copy", shortcut: "Ctrl+C", onClick: () => useSchematicStore.getState().copySelected() },
      { type: "item", label: "Paste", shortcut: "Ctrl+V", onClick: () => addToActiveView(useSchematicStore.getState().pasteClipboard) },
      { type: "item", label: "Delete", shortcut: "Del", onClick: () => useSchematicStore.getState().removeSelected() },
      { type: "separator" },
      { type: "item", label: "Select All", shortcut: "Ctrl+A", onClick: () => useSchematicStore.getState().selectAll() },
      { type: "separator" },
      { type: "item", label: "Reset All Routes", title: "Clear every manual route so the whole schematic re-auto-routes (undoable)", onClick: () => useSchematicStore.getState().clearAllManualWaypoints() },
    ],
    Insert: [
      { type: "item", label: "Add Image or PDF...", title: "Put a picture or a PDF page behind the devices and cables", onClick: () => addImage() },
      { type: "separator" },
      { type: "item", label: "Add Rectangle", onClick: () => addAnnotation("rectangle") },
      { type: "item", label: "Add Ellipse", onClick: () => addAnnotation("ellipse") },
      { type: "item", label: "Add Circle", onClick: () => addAnnotation("circle") },
      { type: "item", label: "Add Diamond", onClick: () => addAnnotation("diamond") },
      { type: "item", label: "Add Triangle", onClick: () => addAnnotation("triangle") },
    ],
    View: [
      {
        type: "item",
        label: "Print View",
        shortcut: "F9",
        checked: printView,
        onClick: () => useSchematicStore.getState().setPrintView(!printView),
      },
      {
        type: "item",
        label: "Show Owned Gear",
        checked: showOwnedGearPane,
        onClick: () => {
          const s = useSchematicStore.getState();
          s.setShowOwnedGearPane(!s.showOwnedGearPane);
        },
      },
      {
        type: "item",
        label: "Hide Unconnected Ports",
        checked: useSchematicStore.getState().hideUnconnectedPorts,
        onClick: () => {
          const s = useSchematicStore.getState();
          s.setHideUnconnectedPorts(!s.hideUnconnectedPorts);
        },
      },
      {
        type: "item",
        label: "Show IP Addresses",
        checked: useSchematicStore.getState().showPortAddresses,
        onClick: () => {
          const s = useSchematicStore.getState();
          s.setShowPortAddresses(!s.showPortAddresses);
        },
      },
      {
        type: "item",
        label: "Minimap",
        checked: useSchematicStore.getState().showMinimap,
        onClick: () => {
          const s = useSchematicStore.getState();
          s.setShowMinimap(!s.showMinimap);
        },
      },
      {
        type: "item",
        label: "Auto-Route Edges",
        checked: useSchematicStore.getState().autoRoute,
        onClick: () => useSchematicStore.getState().toggleAutoRoute(),
      },
      {
        type: "item",
        label: "Show Signal Flow",
        title: "Animate each connection in the direction of its signal",
        checked: useSignalFlowView.getState().on,
        onClick: toggleSignalFlow,
      },
      { type: "separator" },
      {
        type: "item",
        label: "Debug Edges",
        shortcut: "Ctrl+B",
        checked: useSchematicStore.getState().debugEdges,
        onClick: () => useSchematicStore.getState().toggleDebugEdges(),
      },
    ],
    Export: [
      { type: "item", label: "Export as PNG", onClick: doExportPng },
      { type: "item", label: "Export as SVG", onClick: doExportSvg },
      { type: "item", label: "Export as DXF", onClick: doExportDxf },
      { type: "item", label: "Export as PDF", onClick: doExportPdf },
      { type: "item", label: "Export Rack PDF", onClick: doExportRackPdf },
      { type: "item", label: "Export Print Sheets", onClick: doExportPrintSheets },
      { type: "separator" },
      { type: "item", label: "Title Block...", onClick: () => setShowTitleBlockDialog(true) },
    ],
    Reports: [
      { type: "item", label: "Device List...", onClick: () => setReportsTab("devices") },
      { type: "item", label: "Cable Schedule...", onClick: () => setReportsTab("cableSchedule") },
      { type: "item", label: "Patch Panels...", onClick: () => setReportsTab("patchPanel") },
      { type: "item", label: "Pack List...", onClick: () => setReportsTab("packList") },
      { type: "item", label: "Network Report...", onClick: () => setReportsTab("network") },
      { type: "item", label: "Power Report...", onClick: () => setReportsTab("power") },
      { type: "separator" },
      { type: "item", label: "Room Distances...", onClick: () => setShowRoomDistances(true) },
    ],
    Help: [
      {
        type: "item",
        label: "Documentation \u2197",
        onClick: () => window.open("https://docs.easyschematic.live", "_blank", "noopener,noreferrer"),
      },
      {
        type: "item",
        label: "Device Database \u2197",
        onClick: () => window.open("https://devices.easyschematic.live", "_blank", "noopener,noreferrer"),
      },
      { type: "separator" },
      {
        type: "item",
        label: "Landing Page",
        onClick: () => {
          localStorage.removeItem("easyschematic-skip-landing");
          window.location.href = "/";
        },
      },
      {
        type: "item",
        label: "About EasySchematic",
        onClick: () => setShowAboutDialog(true),
      },
    ],
  };

  const menuNames = Object.keys(menus);

  const closeMobileMenu = () => {
    setMobileMenuOpen(false);
    setOpenSection(null);
  };

  const MobileAccordionSection = ({ name, items }: { name: string; items: MenuEntry[] }) => {
    const isOpen = openSection === name;
    return (
      <div className="border-b border-[var(--color-border)]">
        <button
          className="flex items-center justify-between w-full px-4 py-3 text-sm font-medium text-[var(--color-text-heading)] hover:bg-[var(--color-surface-hover)] transition-colors"
          onClick={() => setOpenSection(isOpen ? null : name)}
        >
          {name}
          <svg
            className={`w-4 h-4 text-[var(--color-text-muted)] transition-transform ${isOpen ? "rotate-180" : ""}`}
            fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </button>
        {isOpen && (
          <div className="pb-2 px-2">
            {items.map((entry, i) => {
              if (entry.type === "separator") return <div key={i} className="h-px bg-[var(--color-border)] my-1 mx-2" />;
              return (
                <button
                  key={i}
                  disabled={entry.disabled}
                  onClick={() => {
                    entry.onClick();
                    closeMobileMenu();
                  }}
                  className="flex items-center w-full px-4 py-2.5 text-sm rounded hover:bg-[var(--color-surface-hover)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors text-left gap-3"
                >
                  <span className="w-5 text-center shrink-0 text-xs">
                    {entry.checked != null ? (entry.checked ? "\u2713" : "") : ""}
                  </span>
                  <span className="flex-1 text-[var(--color-text)]">{entry.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div ref={menuBarRef}>
      {/* Desktop menu bar */}
      <div className="hidden md:flex h-10 bg-[var(--color-surface)] border-b border-[var(--color-border)] items-center px-1 shrink-0 select-none">
        {/* Left: logo + brand + menus */}
        <div className="flex items-center">
          <div className="flex items-center gap-2 px-3 shrink-0">
            <img src="/favicon.svg" alt="" className="w-5 h-5" />
            <span className="text-xs font-semibold text-[var(--color-text-heading)] tracking-tight">
              EasySchematic
            </span>
          </div>
          <div className="w-px h-5 bg-[var(--color-border)]" />
          {menuNames.map((name) => (
            <div key={name} className="relative">
              <button
                className={`px-3 py-1.5 text-xs rounded transition-colors cursor-pointer ${
                  openMenu === name
                    ? "bg-[var(--color-surface-hover)] text-[var(--color-text-heading)]"
                    : "text-[var(--color-text)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-heading)]"
                }`}
                onClick={() => setOpenMenu(openMenu === name ? null : name)}
                onMouseEnter={() => {
                  if (openMenu && openMenu !== name) setOpenMenu(name);
                }}
              >
                {name}
              </button>
              {openMenu === name && (
                <MenuDropdown items={menus[name]} onClose={closeMenu} />
              )}
            </div>
          ))}
        </div>

        {/* Center: schematic name */}
        <div className="flex-1 flex justify-center">
          {editingName ? (
            <input
              className="bg-transparent text-[var(--color-text-heading)] text-sm font-semibold outline-none border-b border-blue-500 max-w-[200px] text-center"
              value={nameValue}
              onChange={(e) => setNameValue(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitName();
                if (e.key === "Escape") setEditingName(false);
              }}
              autoFocus
            />
          ) : (
            <span className="flex items-center gap-1.5">
              <span
                className="text-sm font-semibold text-[var(--color-text-heading)] cursor-pointer hover:text-blue-600 transition-colors"
                onDoubleClick={() => {
                  setNameValue(schematicName);
                  setEditingName(true);
                }}
                title="Double-click to rename"
              >
                {schematicName}
              </span>
              {cloudSchematicId && (
                <span
                  title={
                    !isOnline ? "Offline — cloud sync paused" :
                    cloudSavedAt ? `Cloud saved: ${new Date(cloudSavedAt + "Z").toLocaleString()}` : "Cloud-backed schematic"
                  }
                >
                  <svg className={`w-3.5 h-3.5 ${isOnline ? "text-blue-500" : "text-amber-500"}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 15a4 4 0 004 4h9a5 5 0 10-.1-9.999 5.002 5.002 0 10-9.78 2.096A4.001 4.001 0 003 15z" />
                  </svg>
                </span>
              )}
              {fileHandle && !cloudSchematicId && (
                <span title={`Saving to: ${fileHandle.name}`}>
                  <svg className="w-3.5 h-3.5 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 3v18l7-5 7 5V3H5z" />
                  </svg>
                </span>
              )}
              {!isOnline && (
                <span
                  className="text-[9px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700"
                  title="No internet connection. Editing works normally — save to your computer via File → Save."
                >
                  Offline
                </span>
              )}
            </span>
          )}
        </div>

        {/* Right: undo/redo + alignment */}
        <div className="flex items-center gap-1">
          <button
            title="Undo (Ctrl+Z)"
            disabled={undoSize === 0}
            onClick={undo}
            className="p-1.5 rounded hover:bg-[var(--color-surface-hover)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer text-[var(--color-text)]"
          >
            <svg viewBox="0 0 16 16" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 7h7a3 3 0 0 1 0 6H9" />
              <path d="M6 4 3 7l3 3" />
            </svg>
          </button>
          <button
            title="Redo (Ctrl+Shift+Z)"
            disabled={redoSize === 0}
            onClick={redo}
            className="p-1.5 rounded hover:bg-[var(--color-surface-hover)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer text-[var(--color-text)]"
          >
            <svg viewBox="0 0 16 16" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
              <path d="M13 7H6a3 3 0 0 0 0 6h1" />
              <path d="M10 4l3 3-3 3" />
            </svg>
          </button>
          <div className="w-px h-5 bg-[var(--color-border)] mx-1" />
          <AlignmentMenu />
          <div className="w-px h-5 bg-[var(--color-border)] mx-1" />
          <button
            onClick={toggleTheme}
            title={isDark ? "Switch to light mode" : "Switch to dark mode"}
            className="p-1.5 rounded hover:bg-[var(--color-surface-hover)] transition-colors cursor-pointer text-[var(--color-text)]"
          >
            {isDark ? (
              <svg viewBox="0 0 16 16" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
                <circle cx="8" cy="8" r="3.5" />
                <path d="M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3.05 3.05l1.06 1.06M11.89 11.89l1.06 1.06M3.05 12.95l1.06-1.06M11.89 4.11l1.06-1.06" />
              </svg>
            ) : (
              <svg viewBox="0 0 16 16" className="w-4 h-4" fill="currentColor">
                <path d="M6 .278a.77.77 0 0 1 .08.858 7.208 7.208 0 0 0-.878 3.46c0 4.021 3.278 7.277 7.318 7.277.527 0 1.04-.055 1.533-.16a.787.787 0 0 1 .81.316.733.733 0 0 1-.031.893A8.349 8.349 0 0 1 8.344 16C3.734 16 0 12.286 0 7.71 0 4.266 2.114 1.312 5.124.06A.752.752 0 0 1 6 .278z" />
              </svg>
            )}
          </button>
          <div className="w-px h-5 bg-[var(--color-border)] mx-1" />
          <UserMenuButton />
        </div>
      </div>

      {/* Mobile header bar */}
      <div className="flex md:hidden h-10 bg-[var(--color-surface)] border-b border-[var(--color-border)] items-center px-3 shrink-0 select-none justify-between">
        <img src="/favicon.svg" alt="" className="w-5 h-5" />
        <span className="text-sm font-semibold text-[var(--color-text-heading)] truncate mx-3 flex-1 text-center">
          {schematicName}
        </span>
        <button
          onClick={() => setMobileMenuOpen(true)}
          className="p-1 rounded hover:bg-[var(--color-surface-hover)] transition-colors text-[var(--color-text)]"
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
            <line x1="4" y1="6" x2="20" y2="6" />
            <line x1="4" y1="12" x2="20" y2="12" />
            <line x1="4" y1="18" x2="20" y2="18" />
          </svg>
        </button>
      </div>

      {/* Mobile menu overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-[100] bg-[var(--color-surface)] flex flex-col">
          {/* Overlay header: undo/redo + close */}
          <div className="flex items-center justify-between px-3 h-12 border-b border-[var(--color-border)] shrink-0">
            <div className="flex items-center gap-2">
              <button
                disabled={undoSize === 0}
                onClick={undo}
                className="p-2 rounded hover:bg-[var(--color-surface-hover)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors text-[var(--color-text)]"
              >
                <svg viewBox="0 0 16 16" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 7h7a3 3 0 0 1 0 6H9" />
                  <path d="M6 4 3 7l3 3" />
                </svg>
              </button>
              <button
                disabled={redoSize === 0}
                onClick={redo}
                className="p-2 rounded hover:bg-[var(--color-surface-hover)] disabled:opacity-30 disabled:cursor-not-allowed transition-colors text-[var(--color-text)]"
              >
                <svg viewBox="0 0 16 16" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M13 7H6a3 3 0 0 0 0 6h1" />
                  <path d="M10 4l3 3-3 3" />
                </svg>
              </button>
            </div>
            <span className="text-sm font-semibold text-[var(--color-text-heading)]">Menu</span>
            <div className="flex items-center gap-1">
              <button
                onClick={toggleTheme}
                title={isDark ? "Switch to light mode" : "Switch to dark mode"}
                className="p-2 rounded hover:bg-[var(--color-surface-hover)] transition-colors text-[var(--color-text)]"
              >
                {isDark ? (
                  <svg viewBox="0 0 16 16" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="8" cy="8" r="3.5" />
                    <path d="M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3.05 3.05l1.06 1.06M11.89 11.89l1.06 1.06M3.05 12.95l1.06-1.06M11.89 4.11l1.06-1.06" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 16 16" className="w-5 h-5" fill="currentColor">
                    <path d="M6 .278a.77.77 0 0 1 .08.858 7.208 7.208 0 0 0-.878 3.46c0 4.021 3.278 7.277 7.318 7.277.527 0 1.04-.055 1.533-.16a.787.787 0 0 1 .81.316.733.733 0 0 1-.031.893A8.349 8.349 0 0 1 8.344 16C3.734 16 0 12.286 0 7.71 0 4.266 2.114 1.312 5.124.06A.752.752 0 0 1 6 .278z" />
                  </svg>
                )}
              </button>
              <button
                onClick={closeMobileMenu}
                className="p-2 rounded hover:bg-[var(--color-surface-hover)] transition-colors text-[var(--color-text)]"
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
                  <line x1="6" y1="6" x2="18" y2="18" />
                  <line x1="18" y1="6" x2="6" y2="18" />
                </svg>
              </button>
            </div>
          </div>

          {/* Scrollable menu sections */}
          <div className="flex-1 overflow-y-auto">
            {menuNames.map((name) => (
              <MobileAccordionSection key={name} name={name} items={menus[name]} />
            ))}

            {/* Panels section */}
            <div className="border-b border-[var(--color-border)]">
              <div className="px-4 py-2 text-[10px] uppercase tracking-wider text-[var(--color-text-muted)]">
                Panels
              </div>
              {[
                { key: "viewOptions", label: "View Options" },
                { key: "showInfo", label: "Show Info" },
                { key: "signalColors", label: "Signal Colors" },
              ].map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => {
                    closeMobileMenu();
                    setActiveMobilePanel(key);
                  }}
                  className="flex items-center w-full px-8 py-2.5 text-sm text-[var(--color-text)] hover:bg-[var(--color-surface-hover)] transition-colors text-left"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Footer: user section */}
          <div className="border-t border-[var(--color-border)] px-4 py-3 shrink-0">
            <UserMenuButton />
          </div>
        </div>
      )}

      {/* Mobile panel overlay */}
      {activeMobilePanel && (
        <div className="fixed inset-0 z-[100] bg-[var(--color-surface)] flex flex-col md:hidden">
          {activeMobilePanel === "viewOptions" && (
            <ViewOptionsPanel mobile onClose={() => setActiveMobilePanel(null)} />
          )}
          {activeMobilePanel === "showInfo" && (
            <ShowInfoPanel mobile onClose={() => setActiveMobilePanel(null)} />
          )}
          {activeMobilePanel === "signalColors" && (
            <SignalColorPanel mobile onClose={() => setActiveMobilePanel(null)} />
          )}
        </div>
      )}

      {/* Hidden file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={handleImport}
      />
      <input
        ref={archiveInputRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={handleImportArchive}
      />

      {reportsTab && (
        <ReportsDialog initialTab={reportsTab} onClose={() => setReportsTab(null)} />
      )}
      {showTitleBlockDialog && (
        <TitleBlockDialog onClose={() => setShowTitleBlockDialog(false)} />
      )}
      {showAboutDialog && (
        <AboutDialog onClose={() => setShowAboutDialog(false)} />
      )}
      {showPreferences && (
        <PreferencesDialog onClose={() => setShowPreferences(false)} />
      )}
      {showRoomDistances && (
        <RoomDistancesDialog onClose={() => setShowRoomDistances(false)} />
      )}
      {showCsvImport && (
        <CsvImportWizard onClose={() => setShowCsvImport(false)} />
      )}
      {showSchematicBrowser && (
        <SchematicBrowser onClose={() => setShowSchematicBrowser(false)} />
      )}
      {archiveToImport && (
        <ConfirmDialog
          {...replacePrompt(archiveToImport.counts)}
          confirmLabel="Replace"
          cancelLabel="Keep mine"
          initialFocus="cancel"
          onConfirm={() => { setArchiveToImport(null); importArchive(archiveToImport, true); }}
          onCancel={() => { setArchiveToImport(null); importArchive(archiveToImport, false); }}
          onDismiss={() => setArchiveToImport(null)}
        />
      )}
      <LoginDialog open={showCloudLogin} onClose={() => setShowCloudLogin(false)} />
    </div>
  );
}
