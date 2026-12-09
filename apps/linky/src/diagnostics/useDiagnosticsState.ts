import {
  diag,
  diagnosticsEnabled,
} from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import { useEffect, useRef } from "react";

/** Logs `fields` each time they change, so the log shows when a screen stopped loading and what it held. */
export const useDiagnosticsState = (
  ev: string,
  fields: Readonly<Record<string, string | number | boolean | null>>,
): void => {
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!diagnosticsEnabled()) return;
    const key = JSON.stringify(fields);
    if (key === last.current) return;
    last.current = key;
    diag(ev, fields);
  });
};
