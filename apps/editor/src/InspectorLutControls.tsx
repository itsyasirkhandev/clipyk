import React, { useRef, useState } from "react";
import type { ColorGrade } from "@clipyk/core/browser";
import {
  addLutLayer,
  groupLutsByPack,
  lutLayersOf,
  removeLutLayer,
  updateLutLayer,
  type LutMenu,
  type LutMenuItem,
  type LutSpaceFilter,
} from "./colorPanel";
import { numberInput } from "./inspectorTypes";
import type { InspectorProps } from "./inspectorTypes";

const SPACE_FILTERS: ReadonlyArray<{ id: LutSpaceFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "rec709", label: "Rec.709" },
  { id: "log", label: "LOG" },
  { id: "utility", label: "Utility" },
];

export const LutSpaceTabs: React.FC<{
  items: readonly LutMenuItem[];
  value: LutSpaceFilter;
  onChange: (next: LutSpaceFilter) => void;
}> = ({ items, value, onChange }) => {
  const present = new Set(items.map((i) => i.inputSpace ?? "unknown"));
  if (present.size < 2) return null;
  return (
    <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 4 }}>
      {SPACE_FILTERS.filter((f) => f.id === "all" || present.has(f.id)).map((f) => {
        const active = value === f.id;
        return (
          <button
            key={f.id}
            type="button"
            className="clipyk-btn clipyk-btn-sm"
            aria-pressed={active}
            onClick={() => onChange(f.id)}
            style={{
              fontSize: 11,
              padding: "2px 7px",
              opacity: active ? 1 : 0.7,
              borderColor: active ? "#6E8BFF" : undefined,
            }}
          >
            {f.label}
          </button>
        );
      })}
    </div>
  );
};

export const LutSelectOptions: React.FC<{
  items: readonly LutMenuItem[];
  prefix?: string;
}> = ({ items, prefix = "" }) => {
  const groups = groupLutsByPack(items);
  if (groups.length <= 1) {
    return (
      <>
        {items.map((l) => (
          <option key={l.file} value={`${prefix}${l.file}`}>
            {l.title} (.cube)
          </option>
        ))}
      </>
    );
  }
  return (
    <>
      {groups.map((g) => (
        <optgroup key={g.pack} label={g.pack}>
          {g.items.map((l) => (
            <option key={l.file} value={`${prefix}${l.file}`}>
              {l.title}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
};

export const LutLayerStack: React.FC<{
  eff: ColorGrade;
  items: readonly LutMenuItem[];
  edits: InspectorProps["edits"];
}> = ({ eff, items, edits }) => {
  const layers = lutLayersOf(eff);
  if (layers.length === 0 || items.length === 0) return null;
  const fallbackLut = items[0]!.file;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
      {layers.slice(1).map((layer, offset) => {
        const idx = offset + 1;
        return (
          <div
            key={`${idx}-${layer.lut}`}
            data-testid={`grade-lut-layer-${idx}`}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 4,
              padding: "6px 8px",
              borderRadius: 6,
              background: "rgba(255,255,255,0.03)",
              border: "1px solid rgba(255,255,255,0.08)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 11, color: "#9A9AA3", whiteSpace: "nowrap" }}>
                Layer {idx + 1}
              </span>
              <select
                aria-label={`LUT layer ${idx + 1}`}
                style={{ ...numberInput, flex: 1, minWidth: 0 }}
                value={layer.lut}
                onChange={(e) =>
                  edits.setColorGrade(updateLutLayer(eff, idx, { lut: e.target.value }))
                }
              >
                <LutSelectOptions items={items} />
              </select>
              <button
                type="button"
                className="clipyk-btn clipyk-btn-sm"
                aria-label={`Remove LUT layer ${idx + 1}`}
                onClick={() => edits.setColorGrade(removeLutLayer(eff, idx))}
                style={{ padding: "2px 6px", fontSize: 11 }}
              >
                ×
              </button>
            </div>
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11,
                color: "#9A9AA3",
              }}
            >
              <span>Blend</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={layer.intensity ?? 0.5}
                onChange={(e) =>
                  edits.setColorGrade(
                    updateLutLayer(eff, idx, { intensity: Number(e.target.value) }),
                    `colorGrade:layer:${idx}`,
                  )
                }
                style={{ flex: 1 }}
              />
              <span style={{ width: 32, textAlign: "right" }}>
                {Math.round((layer.intensity ?? 0.5) * 100)}%
              </span>
            </label>
          </div>
        );
      })}
      {layers.length < 3 ? (
        <button
          type="button"
          className="clipyk-btn clipyk-btn-sm"
          data-testid="add-lut-layer"
          onClick={() => edits.setColorGrade(addLutLayer(eff, fallbackLut))}
          style={{ fontSize: 11, alignSelf: "flex-start" }}
        >
          + Stack LUT layer
        </button>
      ) : null}
    </div>
  );
};

type LutUploadOutcome = { ok: true; file: string; menu?: LutMenu } | { ok: false; error: string };

async function parseUploadResponse(res: Response): Promise<LutUploadOutcome> {
  const body = (await res.json()) as { file?: string; menu?: LutMenu; error?: string };
  if (res.ok && body.file) return { ok: true, file: body.file, menu: body.menu };
  return { ok: false, error: body.error ?? "Could not import LUT" };
}

async function uploadCubeFile(file: File): Promise<LutUploadOutcome> {
  try {
    const content = await file.text();
    const res = await fetch("/api/luts/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: file.name, content }),
    });
    return await parseUploadResponse(res);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Could not import LUT";
    return { ok: false, error: message };
  }
}

export const LutImportButton: React.FC<{
  edits: InspectorProps["edits"];
  onLutMenuChange?: (menu: LutMenu) => void;
}> = ({ edits, onLutMenuChange }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyOutcome = (result: LutUploadOutcome): void => {
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (result.menu && onLutMenuChange) onLutMenuChange(result.menu);
    edits.setColorGrade({ lut: result.file, intensity: 1 });
  };

  const handleFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    setBusy(true);
    setError(null);
    const result = await uploadCubeFile(file);
    setBusy(false);
    if (inputRef.current) inputRef.current.value = "";
    applyOutcome(result);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <input
        ref={inputRef}
        type="file"
        accept=".cube"
        style={{ display: "none" }}
        onChange={(e) => void handleFile(e.target.files?.[0])}
      />
      <button
        type="button"
        className="clipyk-btn clipyk-btn-sm"
        data-testid="import-lut-btn"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
        style={{ fontSize: 11, alignSelf: "flex-start" }}
      >
        {busy ? "Importing…" : "Import .cube"}
      </button>
      {error ? <div style={{ fontSize: 11, color: "#FF7B72" }}>{error}</div> : null}
    </div>
  );
};
