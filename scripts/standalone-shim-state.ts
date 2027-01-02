// Browser shim source bundled inline by scripts/build-standalone-editor.ts
export const SHIM_STATE_JS = `(function () {
  const cfg = window.__CLIPYK_STANDALONE__ || {};
  const WALLPAPER_ASSETS = cfg.wallpapers || {};
  const EMPTY_OVERRIDES = cfg.emptyOverrides || {
    theme: {},
    scenes: {},
    captions: {},
    captionWordsHidden: {},
    captionRangeEdits: [],
    captionLineTiming: {},
    captionLineWindows: {},
    splits: [],
    cuts: [],
    cleanup: { reasons: {}, kept: [], dismissed: [] },
    redactions: [],
    zoomRegions: [],
  };
  const DEFAULT_THEME = cfg.defaultTheme || {
    bg: "#0B0B0E",
    fg: "#FFFFFF",
    accent: "#FFE14D",
    muted: "#9A9AA3",
    cardBg: "#15151B",
    cardBorder: "#2A2A33",
    danger: "#FF5C5C",
    radiusPx: 24,
    fontDisplay: "'Inter', 'Helvetica Neue', 'Arial Black', Arial, sans-serif",
    fontMono: "'SF Mono', 'Cascadia Code', Consolas, monospace",
  };

  const OBJECT_OVERRIDE_KEYS = [
    "theme",
    "scenes",
    "captions",
    "captionWordsHidden",
    "captionLineTiming",
    "captionLineWindows",
    "cleanup",
  ];
  const ARRAY_OVERRIDE_KEYS = ["captionRangeEdits", "splits", "cuts", "redactions", "zoomRegions"];
  const COUNT_OBJECT_KEYS = ["scenes", "captions", "captionWordsHidden", "theme"];
  const COUNT_ARRAY_KEYS = ["captionRangeEdits", "splits", "cuts", "redactions", "zoomRegions"];

  function normalizeOverrides(raw) {
    const base = JSON.parse(JSON.stringify(EMPTY_OVERRIDES));
    if (!raw || typeof raw !== "object") return base;
    const out = Object.assign(base, raw);
    for (const key of OBJECT_OVERRIDE_KEYS) {
      out[key] = Object.assign({}, base[key], raw[key] || {});
    }
    for (const key of ARRAY_OVERRIDE_KEYS) {
      out[key] = Array.isArray(raw[key]) ? raw[key] : [];
    }
    return out;
  }

  function b64ToBlob(b64, mime) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  function isPlayableVideoUrl(val) {
    return typeof val === "string" && /^(?:https?|blob|data):/i.test(val.trim());
  }

  function inferExpectedDurationSec(props) {
    if (!props || typeof props !== "object") return null;
    if (Array.isArray(props.spans) && props.spans.length > 0) {
      let maxSrcOut = 0;
      for (const sp of props.spans) {
        if (sp && typeof sp.srcOut === "number" && sp.srcOut > maxSrcOut) maxSrcOut = sp.srcOut;
      }
      if (maxSrcOut > 0) return maxSrcOut;
    }
    return typeof props.outputDurationSec === "number" && props.outputDurationSec > 0
      ? props.outputDurationSec
      : null;
  }

  function inferExpectedVideoName(props, fallbackName) {
    if (typeof fallbackName === "string" && fallbackName.trim()) return fallbackName.trim();
    const raw = props && typeof props.videoFileName === "string" ? props.videoFileName.trim() : "";
    if (!raw || isPlayableVideoUrl(raw)) return null;
    const parts = raw.split(/[\\\\/]/);
    return parts[parts.length - 1] || raw;
  }

  function synthesizeTranscriptFromProps(props) {
    if (!props || !Array.isArray(props.captionLines)) return null;
    const words = [];
    for (const line of props.captionLines) {
      for (const wd of (line && line.words) || []) {
        words.push({ text: wd.text, start: wd.start, end: wd.end });
      }
    }
    return words.length > 0 ? { language: "en", words } : null;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const val = bytes / Math.pow(1024, exp);
    return \`\${val.toFixed(exp >= 2 ? 2 : 0)} \${units[exp]}\`;
  }

  function formatDur(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return "0:00";
    const s = Math.floor(sec % 60);
    const m = Math.floor((sec / 60) % 60);
    const h = Math.floor(sec / 3600);
    const pad = (x) => String(x).padStart(2, "0");
    return h > 0 ? \`\${h}:\${pad(m)}:\${pad(s)}\` : \`\${m}:\${pad(s)}\`;
  }

  function probeVideoMetadata(blobUrl) {
    return new Promise((resolve, reject) => {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.muted = true;
      v.onloadedmetadata = () => {
        const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 10;
        resolve({ duration: dur, width: v.videoWidth || 1920, height: v.videoHeight || 1080 });
        v.src = "";
      };
      v.onerror = () =>
        reject(new Error("Browser could not decode video metadata (ensure H.264/MP4 or WebM)."));
      v.src = blobUrl;
    });
  }

  function sanitizeInitialRenderProps(rawProps, videoUrl) {
    if (!rawProps || typeof rawProps !== "object") return null;
    const copy = Object.assign({}, rawProps);
    if (videoUrl) {
      copy.videoFileName = videoUrl;
    } else if (!isPlayableVideoUrl(copy.videoFileName)) {
      // Clear bare local filenames until a local Full-HD video is relinked, so the
      // Remotion player doesn't emit broken /media/* 404s before relinking.
      copy.videoFileName = "";
    }
    return copy;
  }

  function createInitialState() {
    const videoBlob = cfg.videoBase64 ? b64ToBlob(cfg.videoBase64, "video/mp4") : null;
    const embeddedUrl = videoBlob ? URL.createObjectURL(videoBlob) : "";
    const directRemoteUrl =
      !embeddedUrl && cfg.renderProps && isPlayableVideoUrl(cfg.renderProps.videoFileName)
        ? String(cfg.renderProps.videoFileName)
        : "";
    const initialVideoUrl = embeddedUrl || directRemoteUrl;
    const renderProps = sanitizeInitialRenderProps(cfg.renderProps || null, initialVideoUrl);
    const expectedVideoName = inferExpectedVideoName(cfg.renderProps || null, cfg.expectedVideoName);
    const expectedDurationSec =
      typeof cfg.expectedDurationSec === "number" && cfg.expectedDurationSec > 0
        ? cfg.expectedDurationSec
        : inferExpectedDurationSec(cfg.renderProps || null);
    return {
      defaultTheme: DEFAULT_THEME,
      customMediaAssets: new Map(Object.entries(cfg.mediaAssets || {})),
      overlayLibrary: [],
      sfxLibrary: Array.isArray(cfg.sfxLibrary) ? cfg.sfxLibrary : [],
      localFiles: new Map(),
      localBlobUrls: new Map(),
      activeDirHandle: null,
      currentWorkdirName: cfg.workdirName || "standalone",
      currentSourceLabel: cfg.sourceLabel || (renderProps ? cfg.workdirName || "Project" : ""),
      expectedVideoName,
      expectedDurationSec,
      durationWarning: null,
      isEmbeddedProxy: Boolean(videoBlob),
      currentVideoBlob: videoBlob,
      currentVideoUrl: initialVideoUrl,
      currentRenderProps: renderProps,
      currentTranscript: cfg.transcript || synthesizeTranscriptFromProps(renderProps),
      currentOverrides: normalizeOverrides(cfg.overrides || null),
      currentFeedback: Array.isArray(cfg.feedback) ? cfg.feedback : [],
      currentCleanup: Array.isArray(cfg.cleanup) ? cfg.cleanup : [],
      savedHandle: null,
      savedHandleName: null,
    };
  }

  const state = createInitialState();

  function revokeOldBlobUrls() {
    for (const url of state.localBlobUrls.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {}
    }
    state.localBlobUrls.clear();
  }

  function getLocalFile(relPath) {
    const clean = String(relPath || "").replace(/^\\/+/, "");
    return state.localFiles.get(clean) || state.localFiles.get(clean.toLowerCase()) || null;
  }

  function getLocalBlobUrl(relPath) {
    const clean = String(relPath || "").replace(/^\\/+/, "");
    if (state.localBlobUrls.has(clean)) return state.localBlobUrls.get(clean);
    const file = getLocalFile(clean);
    if (!file) return null;
    const url = URL.createObjectURL(file);
    state.localBlobUrls.set(clean, url);
    return url;
  }

  function buildIconifyCdnUrl(id, color) {
    const parts = String(id || "").split(":");
    if (parts.length < 2 || !parts[0] || !parts[1]) return "";
    const qs = color ? \`?color=\${encodeURIComponent(color)}\` : "";
    return \`https://api.iconify.design/\${encodeURIComponent(parts[0])}/\${encodeURIComponent(parts[1])}.svg\${qs}\`;
  }

  function resolveIconifyAsset(norm, fallback) {
    try {
      const u = new URL(norm, "http://local");
      return buildIconifyCdnUrl(u.searchParams.get("id"), u.searchParams.get("color"));
    } catch {
      return fallback;
    }
  }

  function resolveLibraryAsset(norm, fallback) {
    try {
      const id = new URL(norm, "http://local").searchParams.get("id");
      const entry = state.overlayLibrary.find((x) => x.id === id);
      if (!entry) return fallback;
      if (entry.previewUrl) return entry.previewUrl;
      return state.customMediaAssets.get(entry.file) || fallback;
    } catch {
      return fallback;
    }
  }

  function resolveSfxAsset(norm, fallback) {
    try {
      const id = new URL(norm, "http://local").searchParams.get("id");
      const snd = state.sfxLibrary.find((s) => s.id === id);
      return (snd && state.customMediaAssets.get(snd.file)) || fallback;
    } catch {
      return fallback;
    }
  }

  function resolveMediaAsset(norm, fallback) {
    const rel = norm.slice("/media/".length);
    return state.customMediaAssets.get(rel) || getLocalBlobUrl(rel) || fallback;
  }

  const ASSET_RESOLVERS = [
    ["/api/iconify/svg", resolveIconifyAsset],
    ["/api/library/file", resolveLibraryAsset],
    ["/api/sfx/audio", resolveSfxAsset],
    ["/media/", resolveMediaAsset],
  ];

  window.__clipykResolveAsset = function (path) {
    if (!path || /^(?:https?|blob|data):/.test(path)) return path;
    const norm = path.startsWith("/") ? path : "/" + path;
    if (WALLPAPER_ASSETS[norm]) return WALLPAPER_ASSETS[norm];
    for (const [prefix, fn] of ASSET_RESOLVERS) {
      if (norm.startsWith(prefix)) return fn(norm, path);
    }
    const bare = norm.replace(/^\\/+/, "");
    return state.customMediaAssets.get(bare) || getLocalBlobUrl(bare) || path;
  };

  function rewriteVideoField(val, fallback) {
    if (!val) return fallback || "";
    if (isPlayableVideoUrl(val)) return val;
    return getLocalBlobUrl(val) || fallback || "";
  }

  function rewritePropsMediaUrls(props, fallbackVideoUrl) {
    const out = JSON.parse(JSON.stringify(props));
    out.videoFileName = rewriteVideoField(out.videoFileName, fallbackVideoUrl);
    if (out.coverInVideo && out.coverInVideo.fileName) {
      out.coverInVideo.fileName = rewriteVideoField(
        out.coverInVideo.fileName,
        out.coverInVideo.fileName,
      );
    }
    return out;
  }

  function countEdits(doc) {
    let n = 0;
    for (const k of COUNT_OBJECT_KEYS) n += Object.keys(doc[k] || {}).length;
    for (const k of COUNT_ARRAY_KEYS) n += (doc[k] || []).length;
    if (doc.frameStyle) n += 1;
    if (doc.colorGrade !== undefined) n += 1;
    if (doc.relight) n += 1;
    const ov = doc.overlays;
    if (ov && (Object.keys(ov.edits || {}).length || (ov.added || []).length)) n += 1;
    return n;
  }

  function computeSourceMode() {
    const hasProps = Boolean(state.currentRenderProps);
    const url = (state.currentRenderProps && state.currentRenderProps.videoFileName) || state.currentVideoUrl || "";
    const hasVideo = isPlayableVideoUrl(url);
    if (!hasProps && !hasVideo) return "empty";
    if (hasProps && !hasVideo) return "needs-video";
    if (state.activeDirHandle) return "disk-rw";
    if (/^https?:/i.test(url)) return "remote-url";
    if (state.isEmbeddedProxy) return "embedded";
    return "disk-stream";
  }

  function buildStatusSnapshot() {
    const url = (state.currentRenderProps && state.currentRenderProps.videoFileName) || state.currentVideoUrl || "";
    return {
      mode: computeSourceMode(),
      sourceLabel: state.currentSourceLabel || state.currentWorkdirName || "",
      expectedVideoName: state.expectedVideoName || null,
      expectedDurationSec: state.expectedDurationSec || null,
      hasPlayableVideo: isPlayableVideoUrl(url),
      hasTimelinePlan: Boolean(state.currentRenderProps),
      hasSavedHandle: Boolean(state.savedHandle),
      savedHandleName: state.savedHandleName || null,
      durationWarning: state.durationWarning || null,
      editCount: countEdits(state.currentOverrides),
    };
  }

  const listeners = new Set();
  let cachedStatus = buildStatusSnapshot();

  function notifyBridgeListeners() {
    cachedStatus = buildStatusSnapshot();
    for (const fn of listeners) {
      try {
        fn();
      } catch {}
    }
  }

  function subscribeBridge(listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function getStatusSnapshot() {
    return cachedStatus;
  }

  function updateStatusBadge(flashText) {
    if (flashText) {
      state.currentSourceLabel = flashText;
    }
    notifyBridgeListeners();
  }

  function triggerEditorReload() {
    notifyBridgeListeners();
    window.dispatchEvent(new Event("clipyk:reload-production"));
  }

  async function writeDiskFile(filename, jsonObj) {
    if (!state.activeDirHandle) return false;
    try {
      const fh = await state.activeDirHandle.getFileHandle(filename, { create: true });
      const writable = await fh.createWritable();
      await writable.write(JSON.stringify(jsonObj, null, 2));
      await writable.close();
      return true;
    } catch {
      return false;
    }
  }

  function jsonRes(data, status = 200) {
    return new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  function emptyChunkSnapshot(lastError = null) {
    return {
      manifest: null,
      running: false,
      playheadSec: 0,
      readyCount: 0,
      totalCount: 0,
      activeChunkId: null,
      lastError,
      stitchedOutPath: null,
    };
  }

  function parseBody(init) {
    if (!init || typeof init.body !== "string") return {};
    return JSON.parse(init.body);
  }

  function resolveInputUrl(input) {
    if (typeof input === "string") return input;
    if (input instanceof URL) return input.href;
    return (input && typeof input.url === "string" && input.url) || "";
  }

  function fromBase64UrlToUint8(encoded) {
    const padded = String(encoded || "").replace(/-/g, "+").replace(/_/g, "/");
    const padLen = (4 - (padded.length % 4)) % 4;
    const bin = atob(padded + "=".repeat(padLen));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async function inflateRawBytes(bytes) {
    if (typeof DecompressionStream !== "function") {
      throw new Error("Browser does not support DecompressionStream('deflate-raw').");
    }
    const ds = new DecompressionStream("deflate-raw");
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  function applyHydratedPlanPayload(payload, explicitVideoUrl) {
    if (!payload || typeof payload !== "object" || !payload.renderProps) return false;
    const rawProps = payload.renderProps;
    const remoteVideo =
      (typeof explicitVideoUrl === "string" && isPlayableVideoUrl(explicitVideoUrl) && explicitVideoUrl) ||
      (typeof payload.videoUrl === "string" && isPlayableVideoUrl(payload.videoUrl) && payload.videoUrl) ||
      (isPlayableVideoUrl(rawProps.videoFileName) ? rawProps.videoFileName : "");
    const existingLocalUrl = !remoteVideo && isPlayableVideoUrl(state.currentVideoUrl) ? state.currentVideoUrl : "";
    const activeVideoUrl = remoteVideo || existingLocalUrl;

    state.expectedVideoName = inferExpectedVideoName(rawProps, payload.expectedVideoName);
    state.expectedDurationSec =
      typeof payload.expectedDurationSec === "number" && payload.expectedDurationSec > 0
        ? payload.expectedDurationSec
        : inferExpectedDurationSec(rawProps);
    state.durationWarning = null;
    state.isEmbeddedProxy = false;
    state.currentVideoUrl = activeVideoUrl;
    if (remoteVideo) state.currentVideoBlob = null;
    state.currentRenderProps = sanitizeInitialRenderProps(rawProps, activeVideoUrl);
    state.currentWorkdirName = payload.workdirName || "hosted-plan";
    state.currentSourceLabel = remoteVideo
      ? state.currentWorkdirName
      : state.expectedVideoName || state.currentWorkdirName;
    state.currentOverrides = normalizeOverrides(payload.overrides || null);
    state.currentTranscript = payload.transcript || synthesizeTranscriptFromProps(state.currentRenderProps);
    state.currentFeedback = Array.isArray(payload.feedback) ? payload.feedback : [];
    state.currentCleanup = Array.isArray(payload.cleanup) ? payload.cleanup : [];
    return true;
  }

  async function hydrateFromLocationHash(reloadAfter) {
    try {
      const hash = (window.location && window.location.hash) || "";
      if (!hash || hash.length < 3) return false;
      const params = new URLSearchParams(hash.slice(1));
      const encoded = params.get("p");
      const videoParam = params.get("video");
      if (!encoded) return false;
      const inflated = await inflateRawBytes(fromBase64UrlToUint8(encoded));
      const payload = JSON.parse(new TextDecoder().decode(inflated));
      const ok = applyHydratedPlanPayload(payload, videoParam);
      if (ok) {
        if (reloadAfter) triggerEditorReload();
        else notifyBridgeListeners();
      }
      return ok;
    } catch (err) {
      console.warn("[clipyk] Failed to decode #p= plan hash:", err);
      return false;
    }
  }

  const readyPromise = hydrateFromLocationHash(false);
  window.addEventListener("hashchange", () => {
    void hydrateFromLocationHash(true);
  });

  window.__clipykShim = {
    state,
    readyPromise,
    normalizeOverrides,
    isPlayableVideoUrl,
    inferExpectedDurationSec,
    inferExpectedVideoName,
    synthesizeTranscriptFromProps,
    inflateRawBytes,
    formatBytes,
    formatDur,
    probeVideoMetadata,
    revokeOldBlobUrls,
    getLocalFile,
    getLocalBlobUrl,
    buildIconifyCdnUrl,
    rewritePropsMediaUrls,
    getStatusSnapshot,
    subscribeBridge,
    notifyBridgeListeners,
    updateStatusBadge,
    triggerEditorReload,
    writeDiskFile,
    jsonRes,
    emptyChunkSnapshot,
    parseBody,
    resolveInputUrl,
  };
})();
`;
