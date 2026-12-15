import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { createConnection, microphone, release, playRemote } from "./rtc";
export { voiceAvailable, ring } from "./rtc";
import type { VoiceMedia } from "@linky-fit/linky-core/lib/voiceCalls";
import { NonBlankString } from "@linky-fit/linky-core/utils/schema";
import { Schema } from "effect";
import { Platform } from "react-native";
import { pushServerUrl, turnHost, localTurn } from "../platform/config";
import { postJson, proveOwnership } from "../push/pushServer";

export type VoiceMode = "automatic" | "private" | "direct";
export interface TurnServer {
  urls: string;
  username: string;
  credential: string;
}

let customTurn: TurnServer | null = null;
export const sessionTurn = () => customTurn;
export const setSessionTurn = (server: TurnServer | null) => {
  customTurn = server;
};

export const modeKey = "linky.voice.mode";
export function readVoiceMode(kv: {
  getItem: (key: string) => string | null;
}): VoiceMode {
  const mode = kv.getItem(modeKey);
  return mode === "private" || mode === "direct" ? mode : "automatic";
}
type Connection = ReturnType<typeof createConnection>;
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
      `turn:${turnHost}:3478?transport=udp`,
      `turn:${turnHost}:3478?transport=tcp`,
      ...(localTurn ? [] : [`turns:${turnHost}:5349?transport=tcp`]),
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
    iceServers.push({ urls: `stun:${turnHost}:3478` });
  if (mode !== "direct") {
    try {
      iceServers.push(
        custom
          ? { ...custom }
          : await Promise.race([
              linkyTurn(nsec),
              new Promise<never>((_, reject) => setTimeout(reject, 6000)),
            ]),
      );
    } catch {
      reportAppLog({
        tag: "voice.call",
        summary: "Voice call · relay credentials unavailable",
        payload: { mode },
      });
      if (mode === "private") throw new Error("TURN unavailable");
    }
  }
  return {
    iceServers,
    iceTransportPolicy: mode === "private" ? "relay" : "all",
  };
}

// Send one encrypted description per side, even when a STUN server never answers.
async function describeLocal(pc: Connection, config: RTCConfiguration) {
  const relayOnly = config.iceTransportPolicy === "relay";
  const hasTurn = config.iceServers?.some((server) => server.username);
  // Android can deliver candidates before setLocalDescription resolves with an older SDP.
  let sdp = "";
  const collect = () => {
    const local = pc.localDescription?.sdp;
    if (local && local.length > sdp.length) sdp = local;
  };
  pc.onicecandidate = collect;
  await pc.setLocalDescription();
  await new Promise<void>((resolve) => {
    let grace: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      clearTimeout(timeout);
      clearTimeout(grace);
      pc.onicegatheringstatechange = null;
      pc.onicecandidate = null;
      resolve();
    };
    const timeout = setTimeout(done, relayOnly ? 7500 : 4000);
    const check = () => {
      collect();
      const complete = pc.iceGatheringState === "complete";
      const ready =
        sdp.includes(" typ relay") || (!hasTurn && sdp.includes(" typ srflx"));
      if (complete && (Platform.OS !== "android" || ready)) done();
      else if (!grace && ready) grace = setTimeout(done, 150);
      else if (!grace && complete && !relayOnly && sdp.includes("a=candidate:"))
        grace = setTimeout(done, 350);
    };
    pc.onicegatheringstatechange = check;
    pc.onicecandidate = check;
    check();
  });
  if (!sdp) throw new Error("No voice description");
  const count = (type: string) =>
    sdp
      .split("\n")
      .filter(
        (line) =>
          line.startsWith("a=candidate:") && line.includes(" typ " + type),
      ).length;
  const relay = count("relay");
  reportAppLog({
    tag: "voice.call",
    summary: "Voice call · local ICE candidates",
    payload: {
      relayOnly,
      relay,
      host: count("host"),
      srflx: count("srflx"),
      complete: pc.iceGatheringState === "complete",
    },
  });
  if (relayOnly && !relay) throw new Error("No TURN candidate");
  return sdp;
}

export async function openVoiceMedia(
  mode: VoiceMode,
  nsec: string,
  connected: () => void,
  failed: () => void,
  interrupted: () => void,
): Promise<VoiceMedia> {
  const custom = sessionTurn();
  let stopAudio: (() => void) | undefined;
  const stream = await microphone();
  const track = stream.getAudioTracks()[0];
  if (!track) throw new Error("No microphone");
  track.onended = failed;
  // Overlap the two credential requests with signaling. ICE still starts only after acceptance.
  const initial = configuration(mode, custom, nsec).catch(() => null);
  let pc: Connection | undefined;
  let closed = false;
  let disconnected: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  function closeConnection() {
    clearTimeout(disconnected);
    if (pc) pc.onconnectionstatechange = null;
    pc?.close();
    pc = undefined;
    stopAudio?.();
    stopAudio = undefined;
  }
  async function create(relayOnly = false) {
    const attempt = ++generation;
    closeConnection();
    const routing = relayOnly && mode === "automatic" ? "private" : mode;
    const config =
      (attempt === 1 && routing === mode ? await initial : null) ??
      (await configuration(routing, custom, nsec));
    if (closed || generation !== attempt) throw new Error("Call ended");
    const connection = createConnection(config);
    pc = connection;
    connection.addTrack(track, stream);
    stopAudio = playRemote(connection, () => {
      if (pc === connection) failed();
    });
    connection.onconnectionstatechange = () => {
      if (pc !== connection) return;
      clearTimeout(disconnected);
      switch (connection.connectionState) {
        case "connected":
          connected();
          break;
        case "failed":
          interrupted();
          break;
        case "disconnected":
          disconnected = setTimeout(interrupted, 2000);
          break;
      }
    };
    return { connection, config };
  }
  return {
    automatic: mode === "automatic",
    async offer(relayOnly) {
      const { connection, config } = await create(relayOnly);
      return describeLocal(connection, config);
    },
    async answer(sdp, relayOnly) {
      const { connection, config } = await create(relayOnly);
      await connection.setRemoteDescription({ type: "offer", sdp });
      return describeLocal(connection, config);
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
      closeConnection();
      release(stream);
    },
  };
}
