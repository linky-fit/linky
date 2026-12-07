import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { useReadCurrentRoute } from "../navigation/navigate";
import { useNetworkReady } from "../shell/useNetworkReady";
import { useInspectorPrefs } from "./useInspector";

const JS_STALL_THRESHOLD_MS = 100;

function ActivePerfMonitor() {
  const readCurrentRoute = useReadCurrentRoute();
  const network = useNetworkReady();
  const networkRef = useRef(network);
  useEffect(() => {
    networkRef.current = network;
  }, [network]);

  const prevNetworkRef = useRef<{
    readonly ready: boolean;
    readonly readyCount: number;
  } | null>(null);
  useEffect(() => {
    const prev = prevNetworkRef.current;
    prevNetworkRef.current = network;
    if (
      prev !== null &&
      prev.ready === network.ready &&
      prev.readyCount === network.readyCount
    ) {
      return;
    }
    const route = readCurrentRoute()?.kind ?? "unknown";
    reportAppLog({
      tag: "perf.networkReady",
      summary: `Network ready -> ${network.ready} (#${network.readyCount}) on ${route}`,
      payload: {
        ready: network.ready,
        readyCount: network.readyCount,
        route,
      },
    });
  }, [network, readCurrentRoute]);

  useEffect(() => {
    let lastState: string = AppState.currentState ?? "unknown";
    let lastChangeAt = performance.now();
    let rafId: number | null = null;
    let lastFrameAt = performance.now();

    const stopLoop = () => {
      if (rafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
      rafId = null;
    };

    const startLoop = () => {
      if (typeof requestAnimationFrame !== "function" || rafId !== null) return;
      lastFrameAt = performance.now();
      const tick = (now: number) => {
        const durationMs = Math.round(now - lastFrameAt);
        lastFrameAt = now;
        if (durationMs >= JS_STALL_THRESHOLD_MS) {
          const route = readCurrentRoute()?.kind ?? "unknown";
          const net = networkRef.current;
          reportAppLog({
            tag: "perf.jsStall",
            summary: `JS thread stalled for ${durationMs} ms on ${route}`,
            payload: {
              durationMs,
              route,
              networkReady: net.ready,
              readyCount: net.readyCount,
            },
          });
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    };

    if (lastState === "active") startLoop();

    const subscription = AppState.addEventListener("change", (nextState) => {
      const now = performance.now();
      const sinceLastMs = Math.round(now - lastChangeAt);
      const from = lastState;
      lastState = nextState;
      lastChangeAt = now;
      const route = readCurrentRoute()?.kind ?? "unknown";
      reportAppLog({
        tag: "perf.appState",
        summary: `App state ${from} -> ${nextState} on ${route}`,
        payload: { from, to: nextState, route, sinceLastMs },
      });
      if (nextState === "active") startLoop();
      else stopLoop();
    });

    return () => {
      stopLoop();
      subscription.remove();
    };
  }, [readCurrentRoute]);

  return null;
}

/** Records foreground/background transitions, network readiness flips, and JS stalls while inspector is enabled. */
export function AppPerfMonitor() {
  const { emitting } = useInspectorPrefs();
  if (!emitting) return null;
  return <ActivePerfMonitor />;
}
