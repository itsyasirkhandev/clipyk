import { useSyncExternalStore } from "react";

export type StandaloneSourceMode =
  | "disk-rw"
  | "disk-stream"
  | "remote-url"
  | "embedded"
  | "needs-video"
  | "empty";

export interface StandaloneStatus {
  readonly mode: StandaloneSourceMode;
  readonly sourceLabel: string;
  readonly expectedVideoName: string | null;
  readonly expectedDurationSec: number | null;
  readonly hasPlayableVideo: boolean;
  readonly hasTimelinePlan: boolean;
  readonly hasSavedHandle: boolean;
  readonly savedHandleName: string | null;
  readonly durationWarning: string | null;
  readonly editCount: number;
}

export interface StandaloneBridge {
  readonly getStatus: () => StandaloneStatus;
  readonly subscribe: (listener: () => void) => () => void;
  readonly linkVideoFile: (file: File) => Promise<void>;
  readonly openNewVideoFile: (file: File) => Promise<void>;
  readonly openWorkdirPicker: () => Promise<void>;
  readonly openBundleFile: (file: File) => Promise<void>;
  readonly openPropsFile: (file: File) => Promise<void>;
  readonly reconnectSavedVideo: () => Promise<void>;
  readonly openExportModal: () => Promise<void>;
  readonly downloadOverrides: () => Promise<void>;
  readonly copyEditsJson: () => Promise<boolean>;
  readonly dismissDurationWarning: () => void;
}

const STANDALONE_CFG_KEY = "__CLIPYK_STANDALONE__" as const;
const STANDALONE_BRIDGE_KEY = "__clipykStandaloneBridge" as const;

interface ClipykStandaloneWindow {
  readonly [STANDALONE_CFG_KEY]?: Record<string, unknown>;
  readonly [STANDALONE_BRIDGE_KEY]?: StandaloneBridge;
}

const DEFAULT_STATUS: StandaloneStatus = {
  mode: "empty",
  sourceLabel: "No video loaded",
  expectedVideoName: null,
  expectedDurationSec: null,
  hasPlayableVideo: false,
  hasTimelinePlan: false,
  hasSavedHandle: false,
  savedHandleName: null,
  durationWarning: null,
  editCount: 0,
};

function readStandaloneWindow(): ClipykStandaloneWindow | null {
  if (typeof window === "undefined") return null;
  return window as unknown as ClipykStandaloneWindow;
}

export function isStandaloneMode(): boolean {
  return Boolean(readStandaloneWindow()?.[STANDALONE_CFG_KEY]);
}

export function getStandaloneBridge(): StandaloneBridge | null {
  return readStandaloneWindow()?.[STANDALONE_BRIDGE_KEY] ?? null;
}

const NOOP_SUBSCRIBE = () => () => {};
const GET_DEFAULT_STATUS = () => DEFAULT_STATUS;

export function useStandaloneStatus(): StandaloneStatus {
  const bridge = getStandaloneBridge();
  return useSyncExternalStore(
    bridge ? bridge.subscribe : NOOP_SUBSCRIBE,
    bridge ? bridge.getStatus : GET_DEFAULT_STATUS,
    GET_DEFAULT_STATUS,
  );
}
