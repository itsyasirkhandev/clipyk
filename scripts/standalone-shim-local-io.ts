// Browser shim source bundled inline by scripts/build-standalone-editor.ts
export const SHIM_LOCAL_IO_JS = `(function () {
  const shim = window.__clipykShim;
  const { state } = shim;

  const IDB_NAME = "clipyk-standalone-handles";
  const IDB_STORE = "video-handles";

  function canUseTopLevelHandles() {
    try {
      return window.top === window && typeof indexedDB !== "undefined" && typeof window.showOpenFilePicker === "function";
    } catch {
      return false;
    }
  }

  function handleStorageKey() {
    return (state.expectedVideoName || state.currentWorkdirName || "default").toLowerCase();
  }

  function openHandleDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function persistVideoHandle(handle) {
    if (!handle || !canUseTopLevelHandles()) return;
    try {
      const db = await openHandleDb();
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(handle, handleStorageKey());
      state.savedHandle = handle;
      state.savedHandleName = handle.name || null;
      shim.notifyBridgeListeners();
    } catch {}
  }

  async function refreshSavedHandleHint() {
    if (!canUseTopLevelHandles()) return;
    try {
      const db = await openHandleDb();
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(handleStorageKey());
      const handle = await new Promise((resolve) => {
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
      state.savedHandle = handle;
      state.savedHandleName = handle && handle.name ? handle.name : null;
      shim.notifyBridgeListeners();
    } catch {}
  }

  function checkDurationMismatch(actualSec) {
    const expected = state.expectedDurationSec;
    if (!expected || !Number.isFinite(expected) || expected <= 0) return null;
    if (Math.abs(actualSec - expected) <= 1.0) return null;
    return \`Linked video is \${shim.formatDur(actualSec)}, while this timeline expects \${shim.formatDur(expected)} \u2014 verify this is the matching source video.\`;
  }

  async function loadSingleLocalVideo(file, fileHandle) {
    const blobUrl = URL.createObjectURL(file);
    try {
      const meta = await shim.probeVideoMetadata(blobUrl);
      shim.revokeOldBlobUrls();
      state.localFiles.clear();
      state.activeDirHandle = null;
      state.isEmbeddedProxy = false;
      state.durationWarning = null;
      state.expectedVideoName = file.name;
      state.expectedDurationSec = meta.duration;
      state.localFiles.set(file.name, file);
      state.localFiles.set(file.name.toLowerCase(), file);
      state.localBlobUrls.set(file.name, blobUrl);
      state.currentVideoBlob = file;
      state.currentVideoUrl = blobUrl;
      state.currentWorkdirName = \`local-video: \${file.name}\`;
      state.currentSourceLabel = \`\${file.name} (\${shim.formatDur(meta.duration)} \u2022 \${meta.width}\u00d7\${meta.height} \u2022 \${shim.formatBytes(file.size)})\`;
      state.currentRenderProps = {
        videoFileName: blobUrl,
        spans: [{ srcIn: 0, srcOut: meta.duration, outIn: 0, outOut: meta.duration }],
        captionLines: [],
        sceneCues: [],
        baseSceneCues: [],
        theme: state.defaultTheme,
        settings: { width: meta.width, height: meta.height, fps: 30 },
        outputDurationSec: meta.duration,
        zoomPlan: [],
        sourceTextRegions: [],
      };
      state.currentTranscript = null;
      state.currentOverrides = shim.normalizeOverrides(null);
      state.currentFeedback = [];
      state.currentCleanup = [];
      if (fileHandle) void persistVideoHandle(fileHandle);
      shim.triggerEditorReload();
    } catch (err) {
      URL.revokeObjectURL(blobUrl);
      shim.notifyBridgeListeners();
      alert(err.message || String(err));
    }
  }

  async function relinkLocalVideo(file, fileHandle) {
    if (!state.currentRenderProps) {
      return loadSingleLocalVideo(file, fileHandle);
    }
    const blobUrl = URL.createObjectURL(file);
    try {
      const meta = await shim.probeVideoMetadata(blobUrl);
      if (state.currentVideoUrl && state.currentVideoUrl.startsWith("blob:")) {
        try {
          URL.revokeObjectURL(state.currentVideoUrl);
        } catch {}
      }
      state.isEmbeddedProxy = false;
      state.localFiles.set(file.name, file);
      state.localFiles.set(file.name.toLowerCase(), file);
      if (state.expectedVideoName) {
        state.localFiles.set(state.expectedVideoName, file);
        state.localFiles.set(state.expectedVideoName.toLowerCase(), file);
      }
      state.localBlobUrls.set(file.name, blobUrl);
      state.currentVideoBlob = file;
      state.currentVideoUrl = blobUrl;
      state.currentRenderProps = Object.assign({}, state.currentRenderProps, {
        videoFileName: blobUrl,
      });
      state.currentSourceLabel = \`\${file.name} (\${meta.width}\u00d7\${meta.height} \u2022 \${shim.formatBytes(file.size)})\`;
      state.durationWarning = checkDurationMismatch(meta.duration);
      if (fileHandle) void persistVideoHandle(fileHandle);
      shim.triggerEditorReload();
    } catch (err) {
      URL.revokeObjectURL(blobUrl);
      shim.notifyBridgeListeners();
      alert(err.message || String(err));
    }
  }

  async function reconnectSavedVideo() {
    const handle = state.savedHandle;
    if (!handle) return;
    try {
      if (typeof handle.requestPermission === "function") {
        const perm = await handle.requestPermission({ mode: "read" });
        if (perm !== "granted") return;
      }
      const file = await handle.getFile();
      await relinkLocalVideo(file, handle);
    } catch (err) {
      alert("Could not reconnect saved video: " + (err && err.message ? err.message : String(err)));
    }
  }

  function indexWorkdirEntries(fileEntries) {
    let firstVideoFile = null;
    for (const { relPath, file } of fileEntries) {
      const clean = relPath.replace(/^\\/+/, "");
      state.localFiles.set(clean, file);
      state.localFiles.set(clean.toLowerCase(), file);
      if (!firstVideoFile && /\\.(mp4|mov|webm|m4v)$/i.test(clean)) {
        firstVideoFile = { relPath: clean, file };
      }
    }
    return firstVideoFile;
  }

  async function resolveWorkdirTranscript(renderProps) {
    const trFile = shim.getLocalFile("transcript.json");
    if (trFile) return JSON.parse(await trFile.text());
    return shim.synthesizeTranscriptFromProps(renderProps);
  }

  async function loadWorkdirFeedback() {
    const fbFile = shim.getLocalFile("feedback.json");
    if (!fbFile) return [];
    try {
      const parsed = JSON.parse(await fbFile.text());
      return Array.isArray(parsed) ? parsed : parsed.comments || [];
    } catch {
      return [];
    }
  }

  async function loadWorkdirCleanup() {
    const clFile = shim.getLocalFile("cleanup.json");
    if (!clFile) return [];
    try {
      const parsed = JSON.parse(await clFile.text());
      return Array.isArray(parsed) ? parsed : parsed.cutlist || [];
    } catch {
      return [];
    }
  }

  function buildWorkdirLabel(dirName, props, fileSize) {
    const dur = props.outputDurationSec || (props.spans && props.spans[0] ? props.spans[0].outOut : 0);
    const w = (props.settings && props.settings.width) || "?";
    const h = (props.settings && props.settings.height) || "?";
    const sizePart = fileSize ? \` \u2022 \${shim.formatBytes(fileSize)}\` : "";
    return \`\${dirName} (\${shim.formatDur(dur)} \u2022 \${w}\u00d7\${h}\${sizePart})\`;
  }

  async function loadLocalWorkdirFromEntries(dirName, fileEntries, dirHandle, keepExistingVideo) {
    const prevVideoUrl = keepExistingVideo && shim.isPlayableVideoUrl(state.currentVideoUrl) ? state.currentVideoUrl : "";
    const prevVideoBlob = keepExistingVideo ? state.currentVideoBlob : null;
    if (!keepExistingVideo) shim.revokeOldBlobUrls();
    state.localFiles.clear();
    state.activeDirHandle = dirHandle || null;
    state.isEmbeddedProxy = false;
    state.durationWarning = null;

    const firstVideoFile = indexWorkdirEntries(fileEntries);
    const propsFile = shim.getLocalFile("render-props.json");
    if (!propsFile) {
      if (firstVideoFile) return loadSingleLocalVideo(firstVideoFile.file);
      shim.notifyBridgeListeners();
      alert("No render-props.json or video file found in that folder or bundle.");
      return;
    }

    const rawProps = JSON.parse(await propsFile.text());
    const videoRel = rawProps.videoFileName || (firstVideoFile && firstVideoFile.relPath) || "mezzanine.mp4";
    const videoFile = shim.getLocalFile(videoRel) || (firstVideoFile && firstVideoFile.file) || null;

    state.expectedVideoName = shim.inferExpectedVideoName(rawProps, videoFile ? videoFile.name : videoRel);
    state.expectedDurationSec = shim.inferExpectedDurationSec(rawProps);

    let activeVideoUrl = "";
    if (videoFile) {
      activeVideoUrl = URL.createObjectURL(videoFile);
      state.localBlobUrls.set(videoRel, activeVideoUrl);
      state.currentVideoBlob = videoFile;
    } else if (shim.isPlayableVideoUrl(rawProps.videoFileName)) {
      activeVideoUrl = rawProps.videoFileName;
      state.currentVideoBlob = null;
    } else if (prevVideoUrl) {
      activeVideoUrl = prevVideoUrl;
      state.currentVideoBlob = prevVideoBlob;
    } else {
      state.currentVideoBlob = null;
    }

    state.currentVideoUrl = activeVideoUrl;
    state.currentRenderProps = shim.rewritePropsMediaUrls(rawProps, activeVideoUrl);
    state.currentWorkdirName = dirName;
    state.currentSourceLabel = videoFile
      ? buildWorkdirLabel(dirName, state.currentRenderProps, videoFile.size)
      : state.expectedVideoName || dirName;

    const ovFile = shim.getLocalFile("overrides.json");
    state.currentOverrides = shim.normalizeOverrides(ovFile ? JSON.parse(await ovFile.text()) : null);
    state.currentTranscript = await resolveWorkdirTranscript(state.currentRenderProps);
    state.currentFeedback = await loadWorkdirFeedback();
    state.currentCleanup = await loadWorkdirCleanup();
    void refreshSavedHandleHint();
    shim.triggerEditorReload();
  }

  function guessMimeFromPath(name) {
    const lower = String(name || "").toLowerCase();
    if (lower.endsWith(".json")) return "application/json";
    if (lower.endsWith(".png")) return "image/png";
    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
    if (lower.endsWith(".webp")) return "image/webp";
    if (lower.endsWith(".svg")) return "image/svg+xml";
    if (lower.endsWith(".gif")) return "image/gif";
    if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "video/mp4";
    if (lower.endsWith(".webm")) return "video/webm";
    if (lower.endsWith(".mov")) return "video/quicktime";
    if (lower.endsWith(".wav")) return "audio/wav";
    if (lower.endsWith(".mp3")) return "audio/mpeg";
    return "application/octet-stream";
  }

  async function extractZipBundleEntries(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    const decoder = new TextDecoder();
    let eocdOffset = -1;
    const minSearch = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minSearch; i -= 1) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) throw new Error("Invalid .clipyk bundle: ZIP central directory not found.");
    const totalEntries = view.getUint16(eocdOffset + 10, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    const entries = [];
    let cursor = cdOffset;
    for (let i = 0; i < totalEntries; i += 1) {
      if (view.getUint32(cursor, true) !== 0x02014b50) break;
      const method = view.getUint16(cursor + 10, true);
      const compSize = view.getUint32(cursor + 20, true);
      const nameLen = view.getUint16(cursor + 28, true);
      const extraLen = view.getUint16(cursor + 30, true);
      const commentLen = view.getUint16(cursor + 32, true);
      const localOffset = view.getUint32(cursor + 42, true);
      const rawName = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
      cursor += 46 + nameLen + extraLen + commentLen;
      if (rawName.endsWith("/") || rawName.includes("..")) continue;
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      const compressed = bytes.subarray(dataStart, dataStart + compSize);
      let rawData;
      if (method === 0) {
        rawData = compressed;
      } else if (method === 8) {
        rawData = await shim.inflateRawBytes(compressed);
      } else {
        continue;
      }
      const cleanName = rawName.replace(/^\\/+/, "");
      const mime = guessMimeFromPath(cleanName);
      entries.push({
        relPath: cleanName,
        file: new File([rawData], cleanName.split("/").pop() || cleanName, { type: mime }),
      });
    }
    return entries;
  }

  async function openBundleFile(file) {
    try {
      const entries = await extractZipBundleEntries(await file.arrayBuffer());
      const name = file.name.replace(/\\.(clipyk|zip)$/i, "") || "bundle";
      await loadLocalWorkdirFromEntries(name, entries, null, true);
    } catch (err) {
      alert("Could not open .clipyk bundle: " + (err && err.message ? err.message : String(err)));
    }
  }

  async function openPropsFile(file) {
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed && typeof parsed === "object" && !parsed.spans && (parsed.cuts || parsed.scenes || parsed.captions)) {
        state.currentOverrides = shim.normalizeOverrides(parsed);
        shim.triggerEditorReload();
        return;
      }
      state.expectedVideoName = shim.inferExpectedVideoName(parsed, state.expectedVideoName);
      state.expectedDurationSec = shim.inferExpectedDurationSec(parsed);
      state.durationWarning = null;
      state.currentRenderProps = shim.rewritePropsMediaUrls(parsed, state.currentVideoUrl);
      if (!state.currentTranscript) {
        state.currentTranscript = shim.synthesizeTranscriptFromProps(state.currentRenderProps);
      }
      void refreshSavedHandleHint();
      shim.triggerEditorReload();
    } catch (e) {
      alert("Invalid JSON file: " + (e && e.message ? e.message : String(e)));
    }
  }

  async function readDirectoryHandleRecursive(dirHandle, prefix = "") {
    const entries = [];
    for await (const [name, handle] of dirHandle.entries()) {
      const rel = prefix ? \`\${prefix}/\${name}\` : name;
      if (handle.kind === "file") {
        entries.push({ relPath: rel, file: await handle.getFile() });
      } else if (handle.kind === "directory" && !name.startsWith(".")) {
        entries.push(...(await readDirectoryHandleRecursive(handle, rel)));
      }
    }
    return entries;
  }

  async function autoFlushUnsavedEdits() {
    const saveBtn = document.querySelector('[data-testid="standalone-save-button"]');
    if (saveBtn && !saveBtn.disabled) {
      saveBtn.click();
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  function openJsonExportModal(payload, copiedOk) {
    const existing = document.getElementById("clipyk-json-modal");
    if (existing) existing.remove();
    const prevFocus = document.activeElement;
    const overlay = document.createElement("div");
    overlay.id = "clipyk-json-modal";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,0.72);display:flex;align-items:center;justify-content:center;padding:16px;font-family:system-ui,-apple-system,sans-serif;";
    overlay.innerHTML = \`
      <div style="background:#15151b;border:1px solid #3f3f46;border-radius:10px;width:min(680px,95vw);max-height:85vh;display:flex;flex-direction:column;padding:16px;gap:10px;color:#f4f4f5;box-shadow:0 20px 50px rgba(0,0,0,0.6);">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <strong style="font-size:13px;">\${copiedOk ? "Copied edits JSON to clipboard" : "Export edits for AI agent or local FFmpeg render"}</strong>
          <button id="clipyk-modal-close" type="button" style="cursor:pointer;background:#27272a;border:1px solid #3f3f46;color:#e4e4e7;padding:4px 10px;border-radius:6px;font-size:12px;">Close</button>
        </div>
        <textarea id="clipyk-modal-ta" readonly style="width:100%;height:340px;background:#0b0b0e;color:#a7f3d0;border:1px solid #27272a;border-radius:6px;padding:10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;resize:vertical;box-sizing:border-box;"></textarea>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <span style="font-size:11px;color:#a1a1aa;">Paste into chat for your agent, or drop <code>overrides.json</code> in your workdir and run <code>clipyk</code></span>
          <div style="display:flex;gap:8px;">
            <button id="clipyk-modal-select" type="button" style="cursor:pointer;background:#2563eb;border:none;color:#fff;padding:6px 12px;border-radius:6px;font-size:12px;font-weight:600;">Copy All</button>
            <button id="clipyk-modal-dl" type="button" style="cursor:pointer;background:#059669;border:none;color:#fff;padding:6px 12px;border-radius:6px;font-size:12px;font-weight:600;">Download overrides.json</button>
          </div>
        </div>
      </div>
    \`;
    const close = () => {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
      if (prevFocus && typeof prevFocus.focus === "function") prevFocus.focus();
    };
    const onKey = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        close();
      }
    };
    document.addEventListener("keydown", onKey);
    document.body.appendChild(overlay);
    const ta = document.getElementById("clipyk-modal-ta");
    ta.value = payload;
    ta.focus();
    ta.select();
    document.getElementById("clipyk-modal-close").onclick = close;
    overlay.addEventListener("click", (ev) => {
      if (ev.target === overlay) close();
    });
    document.getElementById("clipyk-modal-select").onclick = async () => {
      ta.focus();
      ta.select();
      const ok = await copyTextRobust(payload);
      const btn = document.getElementById("clipyk-modal-select");
      if (btn && ok) {
        btn.textContent = "Copied!";
        setTimeout(() => {
          btn.textContent = "Copy All";
        }, 1600);
      }
    };
    document.getElementById("clipyk-modal-dl").onclick = () => void window.__clipykDownloadOverrides();
  }

  async function tryClipboardApi(text) {
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") return false;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  function tryExecCommandCopy(text) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:-9999px;left:-9999px;opacity:0;";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  async function copyTextRobust(text) {
    return (await tryClipboardApi(text)) || tryExecCommandCopy(text);
  }

  function ensureWorkdirFallbackInput() {
    let input = document.getElementById("clipyk-workdir-fallback");
    if (input) return input;
    input = document.createElement("input");
    input.id = "clipyk-workdir-fallback";
    input.type = "file";
    input.setAttribute("webkitdirectory", "");
    input.setAttribute("directory", "");
    input.multiple = true;
    input.style.display = "none";
    input.addEventListener("change", async (ev) => {
      const files = Array.from(ev.target.files || []);
      if (!files.length) return;
      const rootName = (files[0].webkitRelativePath || "workdir").split("/")[0];
      const entries = files.map((file) => {
        const parts = (file.webkitRelativePath || file.name).split("/");
        return { relPath: parts.length > 1 ? parts.slice(1).join("/") : file.name, file };
      });
      await loadLocalWorkdirFromEntries(rootName, entries, null, false);
      ev.target.value = "";
    });
    document.body.appendChild(input);
    return input;
  }

  async function handleOpenWorkdirClick() {
    if (typeof window.showDirectoryPicker === "function") {
      try {
        const dirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
        const entries = await readDirectoryHandleRecursive(dirHandle);
        await loadLocalWorkdirFromEntries(dirHandle.name, entries, dirHandle, false);
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }
    ensureWorkdirFallbackInput().click();
  }

  async function openExportModal() {
    await autoFlushUnsavedEdits();
    const payload = JSON.stringify({ overrides: state.currentOverrides, feedback: state.currentFeedback }, null, 2);
    openJsonExportModal(payload, false);
  }

  async function copyEditsJson() {
    await autoFlushUnsavedEdits();
    const payload = JSON.stringify({ overrides: state.currentOverrides, feedback: state.currentFeedback }, null, 2);
    const ok = await copyTextRobust(payload);
    if (!ok) openJsonExportModal(payload, false);
    return ok;
  }

  async function downloadOverrides() {
    await autoFlushUnsavedEdits();
    const blob = new Blob([JSON.stringify(state.currentOverrides, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "overrides.json";
    a.click();
  }

  window.__clipykOpenExportModal = openExportModal;
  window.__clipykDownloadOverrides = downloadOverrides;

  window.__clipykStandaloneBridge = {
    getStatus: shim.getStatusSnapshot,
    subscribe: shim.subscribeBridge,
    linkVideoFile: (file) => relinkLocalVideo(file),
    openNewVideoFile: (file) => loadSingleLocalVideo(file),
    openWorkdirPicker: handleOpenWorkdirClick,
    openBundleFile,
    openPropsFile,
    reconnectSavedVideo,
    openExportModal,
    downloadOverrides,
    copyEditsJson,
    dismissDurationWarning: () => {
      state.durationWarning = null;
      shim.notifyBridgeListeners();
    },
  };

  window.addEventListener("dragover", (e) => {
    if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) {
      e.preventDefault();
    }
  });

  window.addEventListener("drop", (e) => {
    if (e.defaultPrevented) return;
    const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (!files.length) return;
    e.preventDefault();
    const file = files[0];
    if (/\\.(clipyk|zip)$/i.test(file.name)) {
      void openBundleFile(file);
    } else if (/\\.json$/i.test(file.name)) {
      void openPropsFile(file);
    } else if ((file.type && file.type.startsWith("video/")) || /\\.(mp4|mov|webm|m4v)$/i.test(file.name)) {
      void relinkLocalVideo(file);
    }
  });

  if (shim.readyPromise) {
    void shim.readyPromise.then(() => refreshSavedHandleHint());
  } else {
    void refreshSavedHandleHint();
  }
})();
`;
