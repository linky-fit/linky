import { VoiceCallId, type Pubkey, type VoiceSignal } from "@linky-fit/linkstr";
import { reportAppLog } from "../inspector/appLog";
import { nowSeconds } from "../utils/time";

export interface VoiceMedia {
  offer(): Promise<string>;
  answer(offer: string): Promise<string>;
  connect(answer: string): Promise<void>;
  mute(muted: boolean): void;
  close(): void;
}

export type CallPhase =
  | "incoming"
  | "microphone"
  | "calling"
  | "ringing"
  | "connecting"
  | "connected";
export type CallFailure =
  | "callFailed"
  | "callDeclined"
  | "callNoAnswer"
  | "callMicrophoneDenied";
export interface CallView {
  callId: VoiceCallId;
  incoming: boolean;
  peer: Pubkey;
  phase: CallPhase;
  muted: boolean;
}
interface Call extends CallView {
  device: string | null;
  media: VoiceMedia | null;
  receivedDescription: boolean;
}
interface VoicePorts {
  open: (connected: () => void, failed: () => void) => Promise<VoiceMedia>;
  send: (peer: Pubkey, signal: VoiceSignal) => Promise<boolean>;
  changed: (view: CallView | null) => void;
  ended: (reason: CallFailure) => void;
  missed?: () => void;
}

const trace = (call: Call, action: string) =>
  reportAppLog({
    tag: "voice.call",
    summary: `Voice call · ${action}`,
    links: { call: call.callId },
    payload: { action, incoming: call.incoming },
  });

// Allow a peer's clock to run ahead without extending the local ring timer.
const MAX_SIGNAL_LEAD_SECONDS = 60;

export function createVoiceCalls(ports: VoicePorts) {
  let current: Call | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Relays can deliver a cancellation or the winning device's offer before the invite.
  const finished = new Map<string, number>();
  const remember = (peer: Pubkey, id: VoiceCallId) => {
    for (const [key, until] of finished)
      if (until <= nowSeconds()) finished.delete(key);
    finished.set(peer + id, nowSeconds() + MAX_SIGNAL_LEAD_SECONDS);
  };
  function show(call: Call, phase: CallPhase) {
    call.phase = phase;
    trace(call, phase);
    const { peer, muted, callId, incoming } = call;
    ports.changed({ peer, phase, muted, callId, incoming });
  }
  function send(call: Call, signal: VoiceSignal) {
    trace(call, "send " + signal.type);
    void ports.send(call.peer, signal).then((ok) => {
      if (!ok && current === call && signal.type !== "ringing")
        finish(call, "callFailed", true);
    });
  }
  const stamp = (call: Call) => ({
    callId: call.callId,
    expiresAt: nowSeconds() + 30,
  });
  function finish(call: Call, reason?: CallFailure, notify = false) {
    if (current !== call) return;
    current = null;
    clearTimeout(timer);
    remember(call.peer, call.callId);
    call.media?.close();
    trace(call, reason ?? "ended");
    if (notify) {
      if (call.incoming && !call.device)
        send(call, { ...stamp(call), type: "decline" });
      else
        send(call, {
          ...stamp(call),
          type: "hangup",
          device: call.incoming ? call.device : null,
        });
    }
    ports.changed(null);
    if (reason) ports.ended(reason);
  }
  function deadline(call: Call, seconds: number) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (call.phase === "incoming") {
        ports.missed?.();
        finish(call);
      } else if (call.incoming && call.phase === "microphone") finish(call);
      else
        finish(
          call,
          call.phase === "calling" || call.phase === "ringing"
            ? "callNoAnswer"
            : "callFailed",
          true,
        );
    }, seconds * 1000);
  }
  function begin(peer: Pubkey, callId: VoiceCallId, incoming: boolean) {
    const call: Call = {
      peer,
      callId,
      incoming,
      phase: incoming ? "incoming" : "microphone",
      device: null,
      media: null,
      receivedDescription: false,
      muted: false,
    };
    current = call;
    show(call, call.phase);
    return call;
  }
  async function start(call: Call) {
    try {
      const media = await ports.open(
        () => {
          if (current !== call) return;
          clearTimeout(timer);
          show(call, "connected");
        },
        () => finish(call, "callFailed", true),
      );
      if (current !== call) {
        media.close();
        return;
      }
      call.media = media;
      deadline(call, 30);
      if (call.incoming) {
        call.device = crypto.randomUUID();
        show(call, "connecting");
        send(call, { ...stamp(call), type: "accept", device: call.device });
      } else {
        show(call, "calling");
        send(call, { ...stamp(call), type: "invite" });
      }
    } catch {
      finish(call, "callMicrophoneDenied");
    }
  }
  function receive(peer: Pubkey, signal: VoiceSignal) {
    const { callId, type, expiresAt } = signal;
    const left = expiresAt - nowSeconds();
    if (left <= 0 || left > MAX_SIGNAL_LEAD_SECONDS) return;
    const call = current;
    if (type === "invite") {
      if (call || (finished.get(peer + callId) ?? 0) > nowSeconds()) return;
      const incoming = begin(peer, callId, true);
      deadline(incoming, Math.min(30, left));
      send(incoming, { ...stamp(incoming), type: "ringing" });
      return;
    }
    if (!call || call.peer !== peer || call.callId !== callId) {
      if (
        type === "offer" ||
        (signal.type === "hangup" && signal.device === null)
      )
        remember(peer, callId);
      return;
    }
    trace(call, "receive " + type);
    const waiting =
      !call.incoming && (call.phase === "calling" || call.phase === "ringing");
    switch (signal.type) {
      case "ringing":
        if (waiting) show(call, "ringing");
        break;
      case "decline":
        if (waiting) finish(call, "callDeclined", true);
        break;
      case "hangup":
        if (
          call.incoming
            ? signal.device === null
            : call.device !== null && signal.device === call.device
        )
          finish(call, undefined, !call.incoming);
        break;
      case "accept":
        if (!waiting || !call.media) return;
        call.device = signal.device;
        show(call, "connecting");
        deadline(call, 30);
        void call.media
          .offer()
          .then((sdp) => {
            if (current === call)
              send(call, {
                ...stamp(call),
                type: "offer",
                device: signal.device,
                sdp,
              });
          })
          .catch(() => finish(call, "callFailed", true));
        break;
      case "offer":
        if (!call.incoming) return;
        if (call.device !== signal.device) {
          finish(call);
          return;
        }
        if (
          !call.media ||
          call.phase !== "connecting" ||
          call.receivedDescription
        )
          return;
        call.receivedDescription = true;
        void call.media
          .answer(signal.sdp)
          .then((sdp) => {
            if (current === call)
              send(call, {
                ...stamp(call),
                type: "answer",
                device: signal.device,
                sdp,
              });
          })
          .catch(() => finish(call, "callFailed", true));
        break;
      case "answer":
        if (
          call.incoming ||
          call.device !== signal.device ||
          call.phase !== "connecting" ||
          call.receivedDescription
        )
          return;
        call.receivedDescription = true;
        void call.media
          ?.connect(signal.sdp)
          .catch(() => finish(call, "callFailed", true));
        break;
    }
  }
  return {
    receive,
    dial(peer: Pubkey) {
      if (current) return;
      const call = begin(peer, VoiceCallId.make(crypto.randomUUID()), false);
      deadline(call, 30);
      return start(call);
    },
    answer() {
      if (current?.phase !== "incoming") return;
      show(current, "microphone");
      return start(current);
    },
    toggleMute() {
      if (!current?.media) return;
      current.muted = !current.muted;
      current.media.mute(current.muted);
      trace(current, current.muted ? "mute" : "unmute");
      show(current, current.phase);
    },
    dismiss() {
      if (current?.phase === "incoming") finish(current);
    },
    end() {
      if (current) finish(current, undefined, true);
    },
  };
}
