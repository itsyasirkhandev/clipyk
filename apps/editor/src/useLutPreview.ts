import { useEffect, useState } from "react";
import type { ColorGrade, SvgGradeFilterSpec } from "@clipyk/core/browser";
import { hasLutGrade } from "./colorPanel";

/**
 * Fetches a live SVG approximation for an active `.cube` LUT (or stacked LUT
 * layers) from `/api/luts/preview`, debounced cleanly so dragging exposure or
 * intensity sliders stays responsive without spamming requests.
 */
export function useLutPreviewSpec(activeGrade: ColorGrade | null): SvgGradeFilterSpec | undefined {
  const [state, setState] = useState<{ key: string; spec: SvgGradeFilterSpec | undefined }>({
    key: "",
    spec: undefined,
  });
  const gradeKey = hasLutGrade(activeGrade) ? JSON.stringify(activeGrade) : "";

  useEffect(() => {
    if (!gradeKey || !activeGrade) return undefined;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      void fetch("/api/luts/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ colorGrade: activeGrade }),
        signal: ctrl.signal,
      })
        .then(async (r) => {
          if (!r.ok) return undefined;
          const body = (await r.json()) as { spec?: SvgGradeFilterSpec | null };
          return body.spec ?? undefined;
        })
        .then((spec) => {
          if (!ctrl.signal.aborted) setState({ key: gradeKey, spec });
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setState({ key: gradeKey, spec: undefined });
        });
    }, 40);

    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [gradeKey, activeGrade]);

  if (!gradeKey) return undefined;
  return state.key === gradeKey ? state.spec : state.spec;
}
