import { VoiceCallId, type Pubkey, type VoiceSignal } from "@linky-fit/linkstr";
import { reportAppLog } from "../inspector/appLog";
import { nowSeconds } from "../utils/time";

export interface VoiceMedia {
  readonly automatic?: boolean;
  offer(relayOnly?: boolean): Promise<string>;
  answer(offer: string, relayOnly?: boolean): Promise<string>;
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
  | "reconnecting"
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
  connectedAt: number | null;
  muted: boolean;
}
interface Call extends CallView {
  device: string | null;
  media: VoiceMedia | null;
  receivedDescription: boolean;
  revision: number;
}
interface VoicePorts {
  open: (
    connected: () => void,
    failed: () => void,
    interrupted: () => void,
  ) => Promise<VoiceMedia>;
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
  let cancelled: { peer: Pubkey; hangup: VoiceSignal } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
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
    const { peer, muted, callId, incoming, connectedAt } = call;
    ports.changed({ peer, phase, muted, callId, incoming, connectedAt });
  }
  function send(call: Call, signal: VoiceSignal) {
    trace(call, "send " + signal.type);
    void ports.send(call.peer, signal).then((ok) => {
      if (
        !ok &&
        current === call &&
        call.connectedAt === null &&
        signal.type !== "ringing"
      )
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
    clearTimeout(retry);
    remember(call.peer, call.callId);
    call.media?.close();
    trace(call, reason ?? "ended");
    if (notify) {
      if (call.incoming && !call.device)
        send(call, { ...stamp(call), type: "decline" });
      else {
        const hangup = {
          ...stamp(call),
          type: "hangup",
          device: call.incoming ? call.device : null,
        } as const;
        if (!call.incoming && !call.device)
          cancelled = { peer: call.peer, hangup };
        send(call, hangup);
      }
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
      connectedAt: null,
      revision: 0,
      receivedDescription: false,
      muted: false,
    };
    current = call;
    show(call, call.phase);
    return call;
  }
  async function negotiate(call: Call, offer?: string, relayOnly = false) {
    const { media, device, revision } = call;
    if (!media || !device) return;
    try {
      const sdp = await (offer === undefined
        ? media.offer(relayOnly)
        : media.answer(offer, relayOnly));
      if (current !== call || revision !== call.revision) return;
      if (!revision && media.automatic && offer === undefined)
        retry = setTimeout(() => retryInitial(call), 15000);
      send(call, {
        ...stamp(call),
        type: offer === undefined ? "offer" : "answer",
        device,
        sdp,
        ...(revision ? { revision } : {}),
        ...(relayOnly && offer === undefined ? { relayOnly: true } : {}),
      });
    } catch {
      if (
        current === call &&
        call.revision === revision &&
        call.connectedAt === null
      )
        finish(call, "callFailed", true);
    }
  }

  function retryInitial(call: Call) {
    if (
      current !== call ||
      call.phase !== "connecting" ||
      !call.device ||
      call.revision
    )
      return;
    if (call.incoming) {
      send(call, {
        ...stamp(call),
        type: "restart",
        device: call.device,
        revision: 0,
      });
      return;
    }
    if (!call.media?.automatic) return;
    clearTimeout(retry);
    trace(call, "retry over TURN");
    call.revision++;
    call.receivedDescription = false;
    deadline(call, 30);
    void negotiate(call, undefined, true);
  }

  // Only the original caller offers, even if both devices lose their routes at once.
  function recover(call: Call) {
    if (current !== call || call.phase !== "connected") return;
    show(call, "reconnecting");
    deadline(call, 45);
    async function attempt() {
      if (current !== call || call.phase !== "reconnecting" || !call.device)
        return;
      if (call.incoming) {
        send(call, {
          ...stamp(call),
          type: "restart",
          device: call.device,
          revision: call.revision,
        });
      } else {
        call.revision++;
        call.receivedDescription = false;
        await negotiate(call);
      }
      if (current === call && call.phase === "reconnecting")
        retry = setTimeout(() => void attempt(), 12000);
    }
    void attempt();
  }

  async function start(call: Call) {
    try {
      const media = await ports.open(
        () => {
          if (current !== call) return;
          clearTimeout(timer);
          clearTimeout(retry);
          call.connectedAt ??= nowSeconds();
          show(call, "connected");
        },
        () => finish(call, "callFailed", true),
        () => {
          if (call.connectedAt !== null) recover(call);
          else if (!call.revision && (call.incoming || call.media?.automatic))
            retryInitial(call);
          else finish(call, "callFailed", true);
        },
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
      // A phone that just woke may still be replaying messages from before it subscribed.
      if (
        type === "ringing" &&
        cancelled?.peer === peer &&
        cancelled.hangup.callId === callId &&
        cancelled.hangup.expiresAt > nowSeconds()
      ) {
        const { hangup } = cancelled;
        cancelled = undefined;
        void ports.send(peer, hangup);
      }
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
        void negotiate(call);
        break;
      case "restart":
        if (
          !call.incoming &&
          call.device === signal.device &&
          signal.revision === call.revision
        ) {
          if (call.connectedAt === null) retryInitial(call);
          else recover(call);
        }
        break;
      case "offer":
        if (!call.incoming) return;
        if (signal.device !== call.device) {
          if (call.connectedAt === null && !signal.revision) finish(call);
          return;
        }
        if (!call.media) return;
        if (signal.revision) {
          if (signal.revision <= call.revision) return;
          if (call.connectedAt === null) {
            if (!call.receivedDescription && !signal.relayOnly) return;
            if (!call.revision) deadline(call, 30);
          } else if (call.phase !== "reconnecting") {
            show(call, "reconnecting");
            deadline(call, 45);
          }
          clearTimeout(retry);
          call.revision = signal.revision;
        } else if (call.phase !== "connecting" || call.receivedDescription)
          return;
        call.receivedDescription = true;
        void negotiate(call, signal.sdp, signal.relayOnly);
        break;
      case "answer":
        if (
          call.incoming ||
          call.device !== signal.device ||
          (call.phase !== "connecting" && call.phase !== "reconnecting") ||
          (signal.revision ?? 0) !== call.revision ||
          call.receivedDescription
        )
          return;
        call.receivedDescription = true;
        if (!call.revision && call.media?.automatic) {
          clearTimeout(retry);
          retry = setTimeout(() => retryInitial(call), 5000);
        }
        void call.media?.connect(signal.sdp).catch(() => {
          if (
            call.connectedAt === null &&
            call.revision === (signal.revision ?? 0)
          )
            finish(call, "callFailed", true);
        });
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
