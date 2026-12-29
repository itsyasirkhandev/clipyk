import React, { useEffect, useMemo, useState } from "react";
import {
  SHRINK_PRESETS,
  formatShrinkBytes,
  parseShrinkTarget,
  planShrink,
  type ShrinkCodec,
  type ShrinkMediaInfo,
  type ShrinkPlan,
  type ShrinkPresetId,
} from "@clipyk/core/browser";
import { ModalShell } from "./ModalShell";
import { fetchJsonResponse } from "./editorApi";

export interface ShrinkModalProps {
  onClose: () => void;
}

interface ShrinkInfoResponse {
  ok: boolean;
  inputPath: string;
  sourceKind: "rendered" | "source";
  info: ShrinkMediaInfo;
  error?: string;
}

interface ShrinkRunResult {
  outputPath: string;
  inputBytes: number;
  outputBytes: number;
  width: number;
  height: number;
  fps: number;
  encoder: string;
  attempts: number;
  copied: boolean;
  look: string;
}

interface ShrinkRunResponse {
  ok: boolean;
  copiedToClipboard?: boolean;
  error?: string;
  result?: ShrinkRunResult;
}

interface InfoState {
  loading: boolean;
  data: ShrinkInfoResponse | null;
  error: string | null;
}

const MODAL_PRESETS: readonly ShrinkPresetId[] = [
  "discord",
  "whatsapp-light",
  "email",
  "messenger",
  "whatsapp",
  "gif-discord",
  "gif-4mb",
];

const ACTIVE_PILL_STYLE: React.CSSProperties = {
  borderColor: "var(--accent-select)",
  background: "rgba(91, 140, 255, 0.16)",
  color: "#eef3ff",
};

const DEFAULT_INFO_ERR =
  "Shrink requires the local clipyk edit server with a rendered or source video.";

function toErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function buildPlanFromTarget(
  info: ShrinkMediaInfo,
  targetInput: string,
  codec: ShrinkCodec,
): ShrinkPlan {
  const parsed = parseShrinkTarget(targetInput);
  return planShrink(info, {
    mode: parsed.mode,
    targetBytes: parsed.targetBytes,
    codec: parsed.mode === "gif" ? undefined : codec,
  });
}

function computeLivePlan(
  info: ShrinkMediaInfo | null,
  targetInput: string,
  codec: ShrinkCodec,
): { plan: ShrinkPlan | null; parseError: string | null } {
  if (!info) return { plan: null, parseError: null };
  try {
    return { plan: buildPlanFromTarget(info, targetInput, codec), parseError: null };
  } catch (err) {
    return { plan: null, parseError: toErrorMessage(err, String(err)) };
  }
}

function infoErrorMessage(body: ShrinkInfoResponse | null): string {
  return body?.error ?? DEFAULT_INFO_ERR;
}

function toInfoState(res: { ok: boolean; body: ShrinkInfoResponse | null }): InfoState {
  const valid = res.ok && Boolean(res.body?.ok);
  return valid
    ? { loading: false, data: res.body, error: null }
    : { loading: false, data: null, error: infoErrorMessage(res.body) };
}

async function loadShrinkInfo(): Promise<InfoState> {
  try {
    const res = await fetchJsonResponse<ShrinkInfoResponse>("/api/shrink/info");
    return toInfoState(res);
  } catch {
    return { loading: false, data: null, error: "Could not reach the local clipyk edit server." };
  }
}

function runErrorMessage(body: ShrinkRunResponse | null): string {
  return body?.error ?? "Shrink failed.";
}

function isOkRunBody(body: ShrinkRunResponse | null): boolean {
  return Boolean(body?.ok && body.result);
}

function toRunOutcome(res: { ok: boolean; body: ShrinkRunResponse | null }): {
  done: ShrinkRunResponse | null;
  error: string | null;
} {
  return res.ok && isOkRunBody(res.body)
    ? { done: res.body, error: null }
    : { done: null, error: runErrorMessage(res.body) };
}

async function submitShrinkRequest(payload: {
  target: string;
  codec?: ShrinkCodec;
  clipboard: boolean;
}): Promise<{ done: ShrinkRunResponse | null; error: string | null }> {
  try {
    const res = await fetchJsonResponse<ShrinkRunResponse>("/api/shrink", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return toRunOutcome(res);
  } catch (err) {
    return { done: null, error: toErrorMessage(err, "Shrink request failed.") };
  }
}

function revealOutputPath(outputPath: string | undefined): void {
  if (!outputPath) return;
  void fetchJsonResponse("/api/reveal-output", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: outputPath }),
  }).catch(() => undefined);
}

const ShrinkPresetPicker: React.FC<{
  selected: ShrinkPresetId | "custom";
  onSelect: (id: ShrinkPresetId | "custom") => void;
}> = ({ selected, onSelect }) => (
  <div>
    <span className="clipyk-modal-label">Destination preset</span>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 6 }}>
      {MODAL_PRESETS.map((id) => {
        const meta = SHRINK_PRESETS[id];
        const active = selected === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            className="clipyk-btn"
            style={active ? ACTIVE_PILL_STYLE : undefined}
            onClick={() => onSelect(id)}
          >
            {meta.label} ({Math.round(meta.targetBytes / 1e6)} MB)
          </button>
        );
      })}
      <button
        type="button"
        aria-pressed={selected === "custom"}
        className="clipyk-btn"
        style={selected === "custom" ? ACTIVE_PILL_STYLE : undefined}
        onClick={() => onSelect("custom")}
      >
        Custom
      </button>
    </div>
  </div>
);

const ShrinkCodecControls: React.FC<{
  codec: ShrinkCodec;
  clipboard: boolean;
  onCodecChange: (codec: ShrinkCodec) => void;
  onClipboardChange: (checked: boolean) => void;
}> = ({ codec, clipboard, onCodecChange, onClipboardChange }) => (
  <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
      <span style={{ color: "var(--text-secondary)" }}>Codec</span>
      <select
        aria-label="Video codec"
        value={codec}
        onChange={(e) => onCodecChange(e.target.value as ShrinkCodec)}
        className="clipyk-input"
      >
        <option value="h264">H.264 (universal)</option>
        <option value="h265">H.265 / HEVC (smaller)</option>
        <option value="av1">AV1 (smallest, slower)</option>
        <option value="vp9">VP9 (WebM)</option>
      </select>
    </label>
    <label
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        fontSize: 13,
        color: "var(--text-secondary)",
      }}
    >
      <input
        type="checkbox"
        checked={clipboard}
        onChange={(e) => onClipboardChange(e.target.checked)}
      />
      Copy file to clipboard
    </label>
  </div>
);

const ShrinkPlanNotices: React.FC<{ plan: ShrinkPlan }> = ({ plan }) => (
  <>
    {plan.copy ? (
      <div>Already fits under the cap: fast stream copy with metadata stripped.</div>
    ) : null}
    {plan.warning ? <div style={{ color: "#fde68a" }}>{plan.warning}</div> : null}
    {plan.error ? (
      <div style={{ color: "#fca5a5" }} role="alert">
        {plan.error}
      </div>
    ) : null}
  </>
);

const ShrinkPlanCard: React.FC<{ plan: ShrinkPlan }> = ({ plan }) => {
  const fpsStr = plan.fps.toFixed(plan.fps % 1 === 0 ? 0 : 1);
  return (
    <div
      style={{
        padding: "10px 12px",
        borderRadius: 8,
        background: "rgba(255, 255, 255, 0.04)",
        border: "1px solid rgba(255, 255, 255, 0.09)",
        fontSize: 12,
        color: "var(--text-secondary)",
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <div>
        Plan:{" "}
        <strong style={{ color: "var(--text-primary)" }}>
          {plan.dim.width}×{plan.dim.height}
        </strong>{" "}
        at {fpsStr} fps · est.{" "}
        <strong style={{ color: "var(--text-primary)" }}>{formatShrinkBytes(plan.estimate)}</strong>{" "}
        · quality: <strong style={{ color: "var(--text-primary)" }}>{plan.look}</strong>
      </div>
      <ShrinkPlanNotices plan={plan} />
    </div>
  );
};

const ShrinkDoneBanner: React.FC<{ result: ShrinkRunResult; copiedToClipboard?: boolean }> = ({
  result,
  copiedToClipboard,
}) => (
  <div
    data-testid="shrink-done-banner"
    style={{
      padding: "10px 12px",
      borderRadius: 8,
      background: "rgba(34, 197, 94, 0.12)",
      border: "1px solid rgba(34, 197, 94, 0.35)",
      fontSize: 12,
      color: "#dcfce7",
    }}
  >
    Saved {formatShrinkBytes(result.outputBytes)} ({result.width}×{result.height}, {result.encoder})
    to <code>{result.outputPath}</code>
    {copiedToClipboard ? ". Copied to clipboard." : "."}
  </div>
);

const ShrinkSourceSummary: React.FC<{ data: ShrinkInfoResponse }> = ({ data }) => (
  <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
    Source ({data.sourceKind}):{" "}
    <strong style={{ color: "var(--text-primary)" }}>{formatShrinkBytes(data.info.bytes)}</strong> (
    {data.info.width}×{data.info.height}, {data.info.duration.toFixed(1)}s)
  </div>
);

const ShrinkCustomTargetField: React.FC<{ value: string; onChange: (v: string) => void }> = ({
  value,
  onChange,
}) => (
  <div>
    <label className="clipyk-modal-label" htmlFor="shrink-custom-size">
      Custom size cap (e.g. 10MB, 5MB, 500KB)
    </label>
    <input
      id="shrink-custom-size"
      type="text"
      className="clipyk-input"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder="10MB"
      style={{ width: "100%", marginTop: 4 }}
    />
  </div>
);

const ShrinkModalFooter: React.FC<{
  onClose: () => void;
  done: ShrinkRunResponse | null;
  canRun: boolean;
  running: boolean;
  onShrink: () => void;
}> = ({ onClose, done, canRun, running, onShrink }) => (
  <>
    <button type="button" className="clipyk-btn clipyk-btn-ghost" onClick={onClose}>
      Close
    </button>
    {done?.result ? (
      <button
        type="button"
        className="clipyk-btn"
        data-testid="shrink-reveal-btn"
        onClick={() => revealOutputPath(done.result?.outputPath)}
      >
        Show in folder
      </button>
    ) : null}
    <button
      type="button"
      data-testid="shrink-confirm-btn"
      className="clipyk-btn clipyk-btn-success"
      style={{ padding: "9px 20px", fontSize: 13, fontWeight: 700 }}
      disabled={!canRun}
      onClick={onShrink}
    >
      {running ? "Shrinking…" : "Shrink now"}
    </button>
  </>
);

const ShrinkAlert: React.FC<{ message: string | null }> = ({ message }) =>
  message ? (
    <p style={{ fontSize: 13, color: "#fca5a5" }} role="alert">
      {message}
    </p>
  ) : null;

const ShrinkPlanSection: React.FC<{ parseError: string | null; plan: ShrinkPlan | null }> = ({
  parseError,
  plan,
}) => {
  if (parseError) return <ShrinkAlert message={parseError} />;
  return plan ? <ShrinkPlanCard plan={plan} /> : null;
};

const ShrinkResultSection: React.FC<{
  runError: string | null;
  done: ShrinkRunResponse | null;
}> = ({ runError, done }) => (
  <>
    <ShrinkAlert message={runError} />
    {done?.result ? (
      <ShrinkDoneBanner result={done.result} copiedToClipboard={done.copiedToClipboard} />
    ) : null}
  </>
);

const ShrinkCodecGate: React.FC<{
  plan: ShrinkPlan | null;
  codec: ShrinkCodec;
  clipboard: boolean;
  onCodecChange: (c: ShrinkCodec) => void;
  onClipboardChange: (v: boolean) => void;
}> = ({ plan, codec, clipboard, onCodecChange, onClipboardChange }) =>
  plan && plan.codec !== "gif" ? (
    <ShrinkCodecControls
      codec={codec}
      clipboard={clipboard}
      onCodecChange={onCodecChange}
      onClipboardChange={onClipboardChange}
    />
  ) : null;

const ShrinkModalBody: React.FC<{
  data: ShrinkInfoResponse;
  selectedPreset: ShrinkPresetId | "custom";
  customTarget: string;
  codec: ShrinkCodec;
  clipboard: boolean;
  plan: ShrinkPlan | null;
  parseError: string | null;
  runError: string | null;
  done: ShrinkRunResponse | null;
  onSelectPreset: (id: ShrinkPresetId | "custom") => void;
  onCustomTargetChange: (v: string) => void;
  onCodecChange: (c: ShrinkCodec) => void;
  onClipboardChange: (v: boolean) => void;
}> = (p) => (
  <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 14 }}>
    <ShrinkSourceSummary data={p.data} />
    <ShrinkPresetPicker selected={p.selectedPreset} onSelect={p.onSelectPreset} />
    {p.selectedPreset === "custom" ? (
      <ShrinkCustomTargetField value={p.customTarget} onChange={p.onCustomTargetChange} />
    ) : null}
    <ShrinkCodecGate
      plan={p.plan}
      codec={p.codec}
      clipboard={p.clipboard}
      onCodecChange={p.onCodecChange}
      onClipboardChange={p.onClipboardChange}
    />
    <ShrinkPlanSection parseError={p.parseError} plan={p.plan} />
    <ShrinkResultSection runError={p.runError} done={p.done} />
  </div>
);

const ShrinkInfoGate: React.FC<{ infoState: InfoState; children: React.ReactNode }> = ({
  infoState,
  children,
}) => {
  if (infoState.loading) {
    return (
      <p style={{ marginTop: 16, fontSize: 13, color: "var(--text-secondary)" }}>
        Reading project video metadata…
      </p>
    );
  }
  if (infoState.error) return <ShrinkAlert message={infoState.error} />;
  return infoState.data ? <>{children}</> : null;
};

function useShrinkInfo(): InfoState {
  const [infoState, setInfoState] = useState<InfoState>({
    loading: true,
    data: null,
    error: null,
  });
  useEffect(() => {
    let active = true;
    void loadShrinkInfo().then((next) => {
      if (active) setInfoState(next);
    });
    return () => {
      active = false;
    };
  }, []);
  return infoState;
}

function resolveEffectiveTarget(
  selectedPreset: ShrinkPresetId | "custom",
  customTarget: string,
): string {
  return selectedPreset === "custom" ? customTarget : selectedPreset;
}

function resolveSubmitCodec(plan: ShrinkPlan | null, codec: ShrinkCodec): ShrinkCodec | undefined {
  return plan?.codec === "gif" ? undefined : codec;
}

function isPlanValid(plan: ShrinkPlan | null, parseError: string | null): boolean {
  return !parseError && Boolean(plan && !plan.error);
}

function canRunShrink(
  mediaInfo: ShrinkMediaInfo | null,
  running: boolean,
  plan: ShrinkPlan | null,
  parseError: string | null,
): boolean {
  return Boolean(mediaInfo) && !running && isPlanValid(plan, parseError);
}

function useShrinkController() {
  const infoState = useShrinkInfo();
  const [selectedPreset, setSelectedPreset] = useState<ShrinkPresetId | "custom">("discord");
  const [customTarget, setCustomTarget] = useState("10MB");
  const [codec, setCodec] = useState<ShrinkCodec>("h264");
  const [clipboard, setClipboard] = useState(false);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [done, setDone] = useState<ShrinkRunResponse | null>(null);

  const effectiveTarget = resolveEffectiveTarget(selectedPreset, customTarget);
  const mediaInfo = infoState.data ? infoState.data.info : null;
  const { plan, parseError } = useMemo(
    () => computeLivePlan(mediaInfo, effectiveTarget, codec),
    [mediaInfo, effectiveTarget, codec],
  );
  const canRun = canRunShrink(mediaInfo, running, plan, parseError);

  const handleSelectPreset = (id: ShrinkPresetId | "custom") => {
    setSelectedPreset(id);
    setDone(null);
    setRunError(null);
  };

  const handleShrink = async () => {
    if (!canRun) return;
    setRunning(true);
    setRunError(null);
    setDone(null);
    const res = await submitShrinkRequest({
      target: effectiveTarget,
      codec: resolveSubmitCodec(plan, codec),
      clipboard,
    });
    setDone(res.done);
    setRunError(res.error);
    setRunning(false);
  };

  return {
    infoState,
    selectedPreset,
    customTarget,
    codec,
    clipboard,
    running,
    runError,
    done,
    plan,
    parseError,
    canRun,
    setCustomTarget,
    setCodec,
    setClipboard,
    handleSelectPreset,
    handleShrink,
  };
}

export const ShrinkModal: React.FC<ShrinkModalProps> = ({ onClose }) => {
  const ctrl = useShrinkController();
  return (
    <ModalShell
      onClose={onClose}
      title="Shrink for chat or email"
      subtitle="Fit your video or animated GIF under a platform size cap with automatic bitrate retry."
      testId="shrink-modal"
      footer={
        <ShrinkModalFooter
          onClose={onClose}
          done={ctrl.done}
          canRun={ctrl.canRun}
          running={ctrl.running}
          onShrink={() => void ctrl.handleShrink()}
        />
      }
    >
      <ShrinkInfoGate infoState={ctrl.infoState}>
        {ctrl.infoState.data ? (
          <ShrinkModalBody
            data={ctrl.infoState.data}
            selectedPreset={ctrl.selectedPreset}
            customTarget={ctrl.customTarget}
            codec={ctrl.codec}
            clipboard={ctrl.clipboard}
            plan={ctrl.plan}
            parseError={ctrl.parseError}
            runError={ctrl.runError}
            done={ctrl.done}
            onSelectPreset={ctrl.handleSelectPreset}
            onCustomTargetChange={ctrl.setCustomTarget}
            onCodecChange={ctrl.setCodec}
            onClipboardChange={ctrl.setClipboard}
          />
        ) : null}
      </ShrinkInfoGate>
    </ModalShell>
  );
};
