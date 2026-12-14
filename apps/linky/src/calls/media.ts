import type { VoiceMedia } from "@linky-fit/linky-core/lib/voiceCalls";
import { NonBlankString } from "@linky-fit/linky-core/utils/schema";
import { Schema } from "effect";
import { pushServerUrl } from "../platform/config";
import { postJson, proveOwnership } from "../push/pushServer";

export type VoiceMode = "automatic" | "private" | "direct";
export interface TurnServer {
  urls: string;
  username: string;
  credential: string;
}

export const voiceAvailable = () =>
  typeof RTCPeerConnection !== "undefined" &&
  typeof navigator.mediaDevices?.getUserMedia === "function";

const decodeCredentials = Schema.decodeUnknownSync(
  Schema.Struct({
    username: NonBlankString,
    credential: NonBlankString,
  }),
);

async function linkyTurn(nsec: string): Promise<RTCIceServer> {
  const { proof } = await proveOwnership(pushServerUrl, nsec, "subscribe");
  const response = await postJson(`${pushServerUrl}/turn`, {
    pubkey: proof.pubkey,
    proofs: [proof],
  });
  if (!response.ok) throw new Error("TURN unavailable");
  return {
    urls: [
      "turn:turn.linky.fit:3478?transport=udp",
      "turn:turn.linky.fit:3478?transport=tcp",
      "turns:turn.linky.fit:5349?transport=tcp",
    ],
    ...decodeCredentials(await response.json()),
  };
}

async function configuration(
  mode: VoiceMode,
  custom: TurnServer | null,
  nsec: string,
): Promise<RTCConfiguration> {
  const iceServers: RTCIceServer[] = [];
  if (!custom && mode !== "private")
    iceServers.push({ urls: "stun:turn.linky.fit:3478" });
  if (mode !== "direct") {
    try {
      iceServers.push(
        custom ??
          (await Promise.race([
            linkyTurn(nsec),
            new Promise<never>((_, reject) =>
              setTimeout(reject, mode === "private" ? 6000 : 3000),
            ),
          ])),
      );
    } catch {
      if (mode === "private") throw new Error("TURN unavailable");
    }
  }
  return {
    iceServers,
    iceTransportPolicy: mode === "private" ? "relay" : "all",
  };
}

// Send one encrypted description per side, even when a STUN server never answers.
async function describeLocal(pc: RTCPeerConnection) {
  await pc.setLocalDescription();
  if (pc.iceGatheringState !== "complete")
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timeout);
        pc.onicegatheringstatechange = null;
        resolve();
      };
      const timeout = setTimeout(done, 4000);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === "complete") done();
      };
    });
  const sdp = pc.localDescription?.sdp;
  if (!sdp) throw new Error("No voice description");
  return sdp;
}

export async function openVoiceMedia(
  mode: VoiceMode,
  custom: TurnServer | null,
  nsec: string,
  connected: () => void,
  failed: () => void,
): Promise<VoiceMedia> {
  const audio = new Audio();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const track = stream.getAudioTracks()[0];
  if (!track) throw new Error("No microphone");
  track.onended = failed;
  let pc: RTCPeerConnection | undefined;
  let closed = false;
  let disconnected: ReturnType<typeof setTimeout> | undefined;
  async function create() {
    const config = await configuration(mode, custom, nsec);
    if (closed) throw new Error("Call ended");
    const connection = new RTCPeerConnection(config);
    pc = connection;
    connection.addTrack(track, stream);
    connection.ontrack = ({ track }) => {
      if (closed) return;
      audio.srcObject = new MediaStream([track]);
      void audio.play().catch(failed);
    };
    connection.onconnectionstatechange = () => {
      clearTimeout(disconnected);
      switch (connection.connectionState) {
        case "connected":
          connected();
          break;
        case "failed":
          failed();
          break;
        case "disconnected":
          disconnected = setTimeout(failed, 8000);
          break;
      }
    };
    return connection;
  }
  return {
    offer: async () => describeLocal(await create()),
    async answer(sdp) {
      const connection = await create();
      await connection.setRemoteDescription({ type: "offer", sdp });
      return describeLocal(connection);
    },
    async connect(sdp) {
      if (!pc) throw new Error("No offer");
      await pc.setRemoteDescription({ type: "answer", sdp });
    },
    mute(muted) {
      track.enabled = !muted;
    },
    close() {
      closed = true;
      clearTimeout(disconnected);
      track.stop();
      pc?.close();
      audio.pause();
      audio.srcObject = null;
    },
  };
}

// Browsers may keep audio suspended until the first user gesture.
export function ring() {
  if (typeof AudioContext === "undefined") return;
  const audio = new AudioContext();
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.connect(volume).connect(audio.destination);
  volume.gain.value = 0;
  tone.start();
  function chime() {
    const now = audio.currentTime;
    volume.gain.linearRampToValueAtTime(0.06, now + 0.03);
    volume.gain.linearRampToValueAtTime(0, now + 0.65);
  }
  chime();
  const timer = setInterval(chime, 2500);
  return () => {
    clearInterval(timer);
    tone.stop();
    void audio.close();
  };
}
