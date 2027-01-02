import React, { useEffect, useRef, useState } from "react";
import { ghostButton, menuBackdrop, menuItem, menuPopover, primaryButton } from "./appStyles";
import {
  computePopoverPosition,
  MANUAL_POPOVER_ATTR,
  topLayerPopoverStyle,
  usePopoverMeasure,
} from "./popoverPosition";
import {
  getStandaloneBridge,
  useStandaloneStatus,
  type StandaloneSourceMode,
  type StandaloneStatus,
} from "./standaloneMode";

const STATUS_DOT_COLOR: Record<StandaloneSourceMode, string> = {
  "disk-rw": "#22c55e",
  "disk-stream": "#22c55e",
  "remote-url": "#60a5fa",
  embedded: "#a78bfa",
  "needs-video": "#f59e0b",
  empty: "#71717a",
};

const STATUS_SHORT_LABEL: Record<StandaloneSourceMode, string> = {
  "disk-rw": "Disk R/W",
  "disk-stream": "Full-HD Local",
  "remote-url": "Remote HD",
  embedded: "Preview",
  "needs-video": "Link Video",
  empty: "Ready",
};

function formatDurationShort(sec: number | null): string | null {
  if (sec === null || !Number.isFinite(sec) || sec <= 0) return null;
  const total = Math.floor(sec);
  const pad = (n: number) => String(n).padStart(2, "0");
  const m = Math.floor((total / 60) % 60);
  const h = Math.floor(total / 3600);
  const tail = `${pad(m)}:${pad(total % 60)}`;
  return h > 0 ? `${h}:${tail}` : `${m}:${pad(total % 60)}`;
}

function useFileDropZone(onDropFile: (file: File) => void) {
  const [dragActive, setDragActive] = useState(false);
  const dropProps = {
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      setDragActive(true);
    },
    onDragLeave: () => setDragActive(false),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setDragActive(false);
      const file = e.dataTransfer.files[0];
      if (file) onDropFile(file);
    },
  };
  return { dragActive, dropProps };
}

function makeFileChangeHandler(action: (file: File) => Promise<void> | undefined) {
  return (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void action(file);
  };
}

export const StandaloneStatusPill: React.FC = () => {
  const status = useStandaloneStatus();
  return (
    <span
      data-testid="standalone-status-pill"
      title={status.sourceLabel}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "3px 8px",
        borderRadius: 999,
        background: "var(--bg-elevated)",
        border: "1px solid var(--border-subtle)",
        fontSize: 11,
        fontFamily: "var(--font-mono)",
        color: "var(--text-secondary)",
        maxWidth: 240,
        minWidth: 0,
        flexShrink: 1,
        overflow: "hidden",
        whiteSpace: "nowrap",
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: STATUS_DOT_COLOR[status.mode],
          flexShrink: 0,
        }}
      />
      <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>
        {STATUS_SHORT_LABEL[status.mode]}
      </span>
      {status.sourceLabel ? (
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", color: "var(--text-muted)" }}>
          {status.sourceLabel}
        </span>
      ) : null}
    </span>
  );
};

interface OpenMenuHandlers {
  readonly onLinkVideo: () => void;
  readonly onOpenWorkdir: () => void;
  readonly onOpenBundle: () => void;
  readonly onOpenProps: () => void;
  readonly onOpenNewVideo: () => void;
  readonly onReconnect?: () => void;
  readonly savedHandleName: string | null;
  readonly hasTimelinePlan: boolean;
}

function nextMenuIndex(key: string, current: number, length: number): number | null {
  if (key === "Home") return 0;
  if (key === "End") return length - 1;
  if (key === "ArrowUp") return (current - 1 + length) % length;
  if (key === "ArrowDown") return (current + 1) % length;
  return null;
}

function handleMenuKeyDown(e: React.KeyboardEvent<HTMLDivElement>, onClose: () => void): void {
  if (e.key === "Escape") {
    e.stopPropagation();
    onClose();
    return;
  }
  const items = Array.from(
    e.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)'),
  );
  const next = nextMenuIndex(
    e.key,
    items.indexOf(document.activeElement as HTMLButtonElement),
    items.length,
  );
  if (next === null) return;
  e.preventDefault();
  items[next]?.focus({ preventScroll: true });
}

function measureMenuBelowAnchor(
  targetEl: HTMLElement,
  anchorEl: HTMLElement | null,
): ReturnType<typeof computePopoverPosition> | null {
  if (!anchorEl) return null;
  const rect = targetEl.getBoundingClientRect();
  return computePopoverPosition({
    anchor: anchorEl.getBoundingClientRect(),
    popover: {
      width: Math.max(targetEl.offsetWidth, rect.width, 230),
      height: Math.max(targetEl.scrollHeight, rect.height, 180),
    },
    viewport: { width: window.innerWidth, height: window.innerHeight },
    gap: 4,
  });
}

const StandaloneMenuButton: React.FC<{
  testId: string;
  label: string;
  onClick: () => void;
}> = ({ testId, label, onClick }) => (
  <button
    type="button"
    data-testid={testId}
    className="clipyk-menu-item"
    style={menuItem}
    role="menuitem"
    onClick={onClick}
  >
    {label}
  </button>
);

const StandaloneOpenMenuPopover: React.FC<{
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  handlers: OpenMenuHandlers;
}> = ({ anchorRef, onClose, handlers }) => {
  const popoverRef = useRef<HTMLDivElement>(null);
  const pos = usePopoverMeasure(
    popoverRef,
    {
      open: true,
      topLayer: true,
      listenScroll: true,
      measure: (el) => measureMenuBelowAnchor(el, anchorRef.current),
    },
    [anchorRef],
  );

  useEffect(() => {
    popoverRef.current
      ?.querySelector<HTMLButtonElement>('button[role="menuitem"]')
      ?.focus({ preventScroll: true });
  }, []);

  const run = (fn: () => void) => () => {
    onClose();
    fn();
  };

  return (
    <>
      <div role="presentation" style={menuBackdrop} onMouseDown={onClose} />
      <div
        ref={popoverRef}
        {...MANUAL_POPOVER_ATTR}
        className="clipyk-popover clipyk-top-popover"
        style={topLayerPopoverStyle(pos, { ...menuPopover, minWidth: 230 })}
        role="menu"
        aria-label="Open media or project"
        onKeyDown={(e) => handleMenuKeyDown(e, onClose)}
      >
        {handlers.hasTimelinePlan ? (
          <StandaloneMenuButton
            testId="standalone-menu-link-video"
            label="Link Full-HD Video (Keep Edits)"
            onClick={run(handlers.onLinkVideo)}
          />
        ) : null}
        {handlers.onReconnect && handlers.savedHandleName ? (
          <StandaloneMenuButton
            testId="standalone-menu-reconnect"
            label={`Reconnect ${handlers.savedHandleName}`}
            onClick={run(handlers.onReconnect)}
          />
        ) : null}
        <StandaloneMenuButton
          testId="standalone-menu-workdir"
          label="Open Workdir Folder…"
          onClick={run(handlers.onOpenWorkdir)}
        />
        <StandaloneMenuButton
          testId="standalone-menu-bundle"
          label="Open .clipyk Bundle…"
          onClick={run(handlers.onOpenBundle)}
        />
        <StandaloneMenuButton
          testId="standalone-menu-props"
          label="Attach render-props.json…"
          onClick={run(handlers.onOpenProps)}
        />
        <hr
          aria-hidden="true"
          style={{ border: "none", borderTop: "1px solid var(--border-subtle)", margin: "4px 2px" }}
        />
        <StandaloneMenuButton
          testId="standalone-menu-new-video"
          label="New Blank Video Project…"
          onClick={run(handlers.onOpenNewVideo)}
        />
      </div>
    </>
  );
};

interface HiddenFileInputsProps {
  readonly linkRef: React.RefObject<HTMLInputElement>;
  readonly newVideoRef: React.RefObject<HTMLInputElement>;
  readonly bundleRef: React.RefObject<HTMLInputElement>;
  readonly propsRef: React.RefObject<HTMLInputElement>;
}

const StandaloneHiddenInputs: React.FC<HiddenFileInputsProps> = ({
  linkRef,
  newVideoRef,
  bundleRef,
  propsRef,
}) => {
  const bridge = getStandaloneBridge();
  return (
    <>
      <input
        ref={linkRef}
        type="file"
        accept="video/*"
        style={{ display: "none" }}
        onChange={makeFileChangeHandler((f) => bridge?.linkVideoFile(f))}
      />
      <input
        ref={newVideoRef}
        type="file"
        accept="video/*"
        style={{ display: "none" }}
        onChange={makeFileChangeHandler((f) => bridge?.openNewVideoFile(f))}
      />
      <input
        ref={bundleRef}
        type="file"
        accept=".clipyk,.zip"
        style={{ display: "none" }}
        onChange={makeFileChangeHandler((f) => bridge?.openBundleFile(f))}
      />
      <input
        ref={propsRef}
        type="file"
        accept=".json,application/json"
        style={{ display: "none" }}
        onChange={makeFileChangeHandler((f) => bridge?.openPropsFile(f))}
      />
    </>
  );
};

export const StandaloneOpenControl: React.FC = () => {
  const status = useStandaloneStatus();
  const [menuOpen, setMenuOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const linkRef = useRef<HTMLInputElement>(null);
  const newVideoRef = useRef<HTMLInputElement>(null);
  const bundleRef = useRef<HTMLInputElement>(null);
  const propsRef = useRef<HTMLInputElement>(null);
  const bridge = getStandaloneBridge();

  const closeMenu = () => {
    setMenuOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };

  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 6, position: "relative" }}>
      <StandaloneHiddenInputs
        linkRef={linkRef}
        newVideoRef={newVideoRef}
        bundleRef={bundleRef}
        propsRef={propsRef}
      />
      {status.hasTimelinePlan && !status.hasPlayableVideo ? (
        <button
          type="button"
          className="clipyk-btn clipyk-btn-primary"
          data-testid="standalone-link-video-button"
          style={{ ...ghostButton, ...primaryButton }}
          onClick={() => linkRef.current?.click()}
          title="Link your local Full-HD video without losing any cuts, captions, zooms, or graphics"
        >
          Link Full-HD Video
        </button>
      ) : null}
      <button
        ref={triggerRef}
        type="button"
        className="clipyk-btn"
        data-testid="standalone-open-menu"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        style={ghostButton}
        onClick={() => setMenuOpen((v) => !v)}
        title="Open local Full-HD video, workdir folder, or .clipyk bundle"
      >
        Open <span aria-hidden="true">▾</span>
      </button>
      {menuOpen ? (
        <StandaloneOpenMenuPopover
          anchorRef={triggerRef}
          onClose={closeMenu}
          handlers={{
            hasTimelinePlan: status.hasTimelinePlan,
            savedHandleName: status.savedHandleName,
            onLinkVideo: () => linkRef.current?.click(),
            onOpenNewVideo: () => newVideoRef.current?.click(),
            onOpenWorkdir: () => void bridge?.openWorkdirPicker(),
            onOpenBundle: () => bundleRef.current?.click(),
            onOpenProps: () => propsRef.current?.click(),
            onReconnect: status.hasSavedHandle
              ? () => void bridge?.reconnectSavedVideo()
              : undefined,
          }}
        />
      ) : null}
    </div>
  );
};

export const StandaloneExportControls: React.FC<{
  dirty: boolean;
  onSave: () => void;
}> = ({ dirty, onSave }) => {
  const [copied, setCopied] = useState(false);
  const bridge = getStandaloneBridge();

  const handleCopy = async () => {
    if (dirty) onSave();
    const ok = (await bridge?.copyEditsJson()) ?? false;
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      {dirty ? (
        <button
          type="button"
          className="clipyk-btn"
          data-testid="standalone-save-button"
          style={ghostButton}
          onClick={onSave}
          title="Save edits to session (and directly to disk when a workdir folder is open)"
        >
          Save
        </button>
      ) : null}
      <button
        type="button"
        className="clipyk-btn"
        data-testid="standalone-copy-json-button"
        style={ghostButton}
        onClick={() => void handleCopy()}
        title="Copy overrides and review notes JSON for your AI agent"
      >
        {copied ? "Copied!" : "Copy JSON"}
      </button>
      <button
        type="button"
        className="clipyk-btn clipyk-btn-primary"
        data-testid="standalone-export-button"
        style={{ ...ghostButton, ...primaryButton }}
        onClick={() => {
          if (dirty) onSave();
          void bridge?.openExportModal();
        }}
        title="Export overrides.json and review notes for local or agent FFmpeg render"
      >
        Export Edits
      </button>
    </div>
  );
};

const RelinkWarningBanner: React.FC<{ warning: string; onDismiss: () => void }> = ({
  warning,
  onDismiss,
}) => (
  <div
    data-testid="standalone-duration-warning"
    role="status"
    style={{
      position: "absolute",
      bottom: 12,
      left: "50%",
      transform: "translateX(-50%)",
      zIndex: 12,
      display: "inline-flex",
      alignItems: "center",
      gap: 10,
      maxWidth: "min(560px, 92%)",
      padding: "7px 12px",
      borderRadius: 8,
      background: "rgba(30, 22, 10, 0.94)",
      border: "1px solid rgba(245, 158, 11, 0.55)",
      color: "#fde68a",
      fontSize: 12,
      boxShadow: "var(--shadow-hud)",
    }}
  >
    <span>{warning}</span>
    <button
      type="button"
      className="clipyk-btn clipyk-btn-sm"
      style={{ ...ghostButton, padding: "2px 8px", fontSize: 11 }}
      onClick={onDismiss}
    >
      Dismiss
    </button>
  </div>
);

function buildExpectedMetaText(status: StandaloneStatus): string {
  const dur = formatDurationShort(status.expectedDurationSec);
  return [status.expectedVideoName, dur].filter(Boolean).join(" • ");
}

const RelinkPromptCard: React.FC<{
  status: StandaloneStatus;
  dragActive: boolean;
  onSelectClick: () => void;
  onReconnect: () => void;
}> = ({ status, dragActive, onSelectClick, onReconnect }) => {
  const expectedMeta = buildExpectedMetaText(status);
  return (
    <div
      style={{
        width: "min(440px, 94%)",
        padding: "20px 22px",
        borderRadius: 12,
        background: "var(--bg-panel)",
        border: dragActive ? "1.5px dashed var(--accent-brand)" : "1px solid var(--border-default)",
        boxShadow: "0 18px 48px rgba(0, 0, 0, 0.55)",
        display: "flex",
        flexDirection: "column",
        gap: 10,
        textAlign: "center",
        alignItems: "center",
      }}
    >
      <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)" }}>
        Timeline ready — link your Full-HD video
      </div>
      <div style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.5 }}>
        All cuts, captions, zooms, backgrounds, and graphics are already loaded. Select or drop your
        original video file to stream straight from disk with zero upload.
      </div>
      {expectedMeta ? (
        <div
          data-testid="standalone-expected-video"
          style={{
            fontSize: 11.5,
            fontFamily: "var(--font-mono)",
            color: "var(--accent-brand)",
            background: "var(--bg-elevated)",
            border: "1px solid var(--border-subtle)",
            borderRadius: 6,
            padding: "4px 10px",
            maxWidth: "100%",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {expectedMeta}
        </div>
      ) : null}
      <div
        style={{
          display: "flex",
          gap: 8,
          flexWrap: "wrap",
          justifyContent: "center",
          marginTop: 4,
        }}
      >
        <button
          type="button"
          className="clipyk-btn clipyk-btn-primary"
          data-testid="standalone-relink-select-btn"
          style={{ ...ghostButton, ...primaryButton, padding: "7px 14px" }}
          onClick={onSelectClick}
        >
          Select Full-HD Video
        </button>
        {status.hasSavedHandle && status.savedHandleName ? (
          <button
            type="button"
            className="clipyk-btn"
            data-testid="standalone-relink-reconnect-btn"
            style={{ ...ghostButton, padding: "7px 12px" }}
            onClick={onReconnect}
          >
            Reconnect {status.savedHandleName}
          </button>
        ) : null}
      </div>
    </div>
  );
};

export const StandaloneRelinkOverlay: React.FC = () => {
  const status = useStandaloneStatus();
  const inputRef = useRef<HTMLInputElement>(null);
  const bridge = getStandaloneBridge();
  const { dragActive, dropProps } = useFileDropZone((file) => void bridge?.linkVideoFile(file));

  if (status.durationWarning && status.hasPlayableVideo) {
    return (
      <RelinkWarningBanner
        warning={status.durationWarning}
        onDismiss={() => bridge?.dismissDurationWarning()}
      />
    );
  }
  if (!status.hasTimelinePlan || status.hasPlayableVideo) return null;

  return (
    <div
      data-testid="standalone-relink-overlay"
      {...dropProps}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 9,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
        background: dragActive ? "rgba(15, 23, 42, 0.86)" : "rgba(11, 11, 14, 0.72)",
        backdropFilter: "blur(6px)",
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept="video/*"
        style={{ display: "none" }}
        onChange={makeFileChangeHandler((f) => bridge?.linkVideoFile(f))}
      />
      <RelinkPromptCard
        status={status}
        dragActive={dragActive}
        onSelectClick={() => inputRef.current?.click()}
        onReconnect={() => void bridge?.reconnectSavedVideo()}
      />
    </div>
  );
};

function dispatchEmptyScreenDrop(file: File): void {
  const bridge = getStandaloneBridge();
  if (/\.(clipyk|zip)$/i.test(file.name)) {
    void bridge?.openBundleFile(file);
  } else if (/\.json$/i.test(file.name)) {
    void bridge?.openPropsFile(file);
  } else {
    void bridge?.openNewVideoFile(file);
  }
}

export const StandaloneEmptyScreen: React.FC = () => {
  const videoInputRef = useRef<HTMLInputElement>(null);
  const bundleInputRef = useRef<HTMLInputElement>(null);
  const bridge = getStandaloneBridge();
  const { dragActive, dropProps } = useFileDropZone(dispatchEmptyScreenDrop);

  return (
    <main
      data-testid="standalone-empty-screen"
      {...dropProps}
      style={{
        flex: 1,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        background: "var(--bg-app)",
      }}
    >
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*"
        style={{ display: "none" }}
        onChange={makeFileChangeHandler((f) => bridge?.openNewVideoFile(f))}
      />
      <input
        ref={bundleInputRef}
        type="file"
        accept=".clipyk,.zip"
        style={{ display: "none" }}
        onChange={makeFileChangeHandler((f) => bridge?.openBundleFile(f))}
      />
      <div
        style={{
          width: "min(520px, 95%)",
          padding: "28px 26px",
          borderRadius: 14,
          background: "var(--bg-panel)",
          border: dragActive
            ? "1.5px dashed var(--accent-brand)"
            : "1px solid var(--border-default)",
          display: "flex",
          flexDirection: "column",
          gap: 14,
          alignItems: "center",
          textAlign: "center",
        }}
      >
        <h1 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "var(--text-primary)" }}>
          clipyk Web Editor
        </h1>
        <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.55 }}>
          Stream Full-HD local videos directly from your SSD with zero upload, or open a{" "}
          <code style={{ fontFamily: "var(--font-mono)" }}>.clipyk</code> plan bundle or workdir
          folder.
        </p>
        <div
          style={{
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            justifyContent: "center",
            marginTop: 4,
          }}
        >
          <button
            type="button"
            className="clipyk-btn clipyk-btn-primary"
            data-testid="standalone-empty-open-video"
            style={{ ...ghostButton, ...primaryButton, padding: "8px 14px" }}
            onClick={() => videoInputRef.current?.click()}
          >
            Open Local Video
          </button>
          <button
            type="button"
            className="clipyk-btn"
            data-testid="standalone-empty-open-workdir"
            style={{ ...ghostButton, padding: "8px 12px" }}
            onClick={() => void bridge?.openWorkdirPicker()}
          >
            Open Workdir Folder
          </button>
          <button
            type="button"
            className="clipyk-btn"
            data-testid="standalone-empty-open-bundle"
            style={{ ...ghostButton, padding: "8px 12px" }}
            onClick={() => bundleInputRef.current?.click()}
          >
            Open .clipyk Bundle
          </button>
        </div>
      </div>
    </main>
  );
};
