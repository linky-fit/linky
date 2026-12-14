import {
  mediaDevices,
  RTCPeerConnection,
  type MediaStream,
} from "react-native-webrtc";

export const voiceAvailable = () => true;
export const microphone = () => mediaDevices.getUserMedia({ audio: true });
export const createConnection = (
  config: ConstructorParameters<typeof RTCPeerConnection>[0],
) => new RTCPeerConnection(config);
export const release = (stream: MediaStream) => stream.release();
// WebRTC plays remote audio through the system call session.
export const playRemote = () => undefined;
export const ring = () => undefined;
