import { AppState, Platform } from "react-native";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { useSyncExternalStore } from "react";
import { RTCAudioSession } from "react-native-webrtc";
import { voice, type Action } from "./voiceModule.native";
import type { Session } from "./system";

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
let foreground: Session | null = null;
let background: Session | null = null;
let pending: string | null = null;
let queued: Action | undefined;
const current = () => foreground ?? background;
const ended = new Map<string, number>();
export const androidCalls =
  Platform.OS === "android"
    ? {
        canShowFullScreen: () => voice.canShowFullScreen(),
        settings: (system: boolean) => voice.openCallAccess(system),
      }
    : null;
export const chooseAudio = () => void voice.chooseAudio();

export const hasSystemCall = () => !!current() || pending !== null;
export const hasForegroundCall = () => foreground !== null;
export const useCallSession = () => useSyncExternalStore(subscribe, current);
export const useCalling = () =>
  useSyncExternalStore(subscribe, hasForegroundCall);
export const useBackgroundCall = () =>
  useSyncExternalStore(subscribe, () => background);

function handle(action: Action) {
  const { kind, id } = action;
  const session = current();
  if (!session && pending === id) {
    if (kind === "answer" || kind === "end" || kind === "dismiss")
      queued = action;
    return;
  }
  if (!session || session.view.callId !== id) return;
  const { calls, view } = session;
  if (kind === "systemAnswer") void calls.answer();
  if (kind === "answer") {
    if (Platform.OS === "android" && AppState.currentState !== "active") {
      const listener = AppState.addEventListener("change", (state) => {
        if (state !== "active") return;
        listener.remove();
        if (current()?.view.callId === id) void calls.answer();
      });
      setTimeout(() => listener.remove(), 30000);
    } else void calls.answer();
  }
  if (kind === "end") calls.end();
  if (kind === "dismiss") {
    if (view.phase === "incoming") calls.dismiss();
    else calls.end();
  }
  if (
    (kind === "mute" || kind === "unmute") &&
    view.muted !== (kind === "mute")
  )
    calls.toggleMute();
}

export function showSystemCall(
  session: Session | null,
  name: string,
  headless = false,
) {
  const previous = headless ? background : foreground;
  if (headless) background = session;
  else foreground = session;
  for (const listener of listeners) listener();
  if (!session) {
    if (previous) {
      for (const [id, until] of ended)
        if (until <= nowSeconds()) ended.delete(id);
      ended.set(previous.view.callId, nowSeconds() + 60);
      void voice.end(previous.view.callId);
    }
    return;
  }
  const { callId, phase, incoming, muted } = session.view;
  void voice.show(callId, name, phase, incoming, muted).catch(() => {
    if (current()?.view.callId === callId) session.calls.end();
  });
  if (queued?.id === callId) {
    const action = queued;
    queued = undefined;
    queueMicrotask(() => handle(action));
  }
}

export async function wakeCall(id: string, wrapId: string) {
  if (hasSystemCall()) return;
  if ((ended.get(id) ?? 0) > nowSeconds()) return voice.end(id);
  pending = id;
  try {
    const { receiveWake } = await import("./wake.native");
    await receiveWake(id, wrapId);
    if (
      Platform.OS === "android" &&
      background &&
      AppState.currentState !== "active"
    ) {
      // Expo releases a cold JS runtime when the notification task resolves.
      await new Promise<void>((resolve) => {
        const check = () => {
          if (background && AppState.currentState !== "active") return;
          stop();
          listener.remove();
          resolve();
        };
        const stop = subscribe(check);
        const listener = AppState.addEventListener("change", check);
      });
    }
  } finally {
    pending = null;
    queued = undefined;
    if (current()?.view.callId !== id) await voice.end(id);
  }
}

export function listenToCalls() {
  const drain = async () => {
    for (const action of await voice.drain()) {
      switch (action.kind) {
        case "wake":
          void wakeCall(action.id, action.wrapId).catch(() => undefined);
          break;
        case "activate":
          RTCAudioSession.audioSessionDidActivate();
          break;
        case "deactivate":
          RTCAudioSession.audioSessionDidDeactivate();
          break;

        default:
          handle(action);
      }
    }
  };
  voice.addListener("onAction", () => void drain());
  void drain();
}
