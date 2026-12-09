import {
  inspectorEventsAtom,
  inspectorHandlerAtom,
  useAtomMount,
  useAtomSet,
} from "@linky-fit/linkstr-react";
import { diagnosticsEnabled } from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import { diagLinkstrEvent } from "@linky-fit/linky-core/diagnostics/evoluDiagnostics";
import { reportInspectorRows } from "@linky-fit/linky-core/inspector/inspector";
import { linkstrEventToRow } from "@linky-fit/linky-core/inspector/linkstrRows";
import { useEffect, useSyncExternalStore } from "react";
import { appInspector } from "./appInspector";

/** Whether the live timeline and the 24-hour log record, kept current. */
export const useInspectorPrefs = () => ({
  live: useSyncExternalStore(appInspector.subscribe, appInspector.liveEnabled),
  logs: useSyncExternalStore(appInspector.subscribe, appInspector.logsEnabled),
  emitting: useSyncExternalStore(
    appInspector.subscribe,
    appInspector.sink.enabled,
  ),
});

/** Feeds the Nostr runtime's diagnostic events into the inspector while it records, and into the Evolu diagnostics log while that does. */
export function LinkstrInspectorBridge() {
  const { emitting } = useInspectorPrefs();
  const setHandler = useAtomSet(inspectorHandlerAtom);
  useAtomMount(inspectorEventsAtom);
  useEffect(() => {
    if (!emitting && !diagnosticsEnabled()) return;
    setHandler({
      onEvent: (event) => {
        diagLinkstrEvent(event);
        if (!emitting) return;
        // A throwing mapping would end the feed; a lost row is the lesser failure.
        try {
          reportInspectorRows([linkstrEventToRow(event, Date.now())]);
        } catch {
          // dropped
        }
      },
    });
    return () => setHandler(null);
  }, [emitting, setHandler]);
  return null;
}
