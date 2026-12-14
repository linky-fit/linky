export const voiceAvailable = () =>
  typeof RTCPeerConnection !== "undefined" &&
  typeof navigator.mediaDevices?.getUserMedia === "function";

export const microphone = () =>
  navigator.mediaDevices.getUserMedia({ audio: true });
export const release = (stream: MediaStream) =>
  stream.getTracks().forEach((track) => track.stop());
export const createConnection = (config: RTCConfiguration) =>
  new RTCPeerConnection(config);

export function playRemote(connection: RTCPeerConnection, failed: () => void) {
  const audio = new Audio();
  connection.ontrack = ({ track }) => {
    audio.srcObject = new MediaStream([track]);
    void audio.play().catch(failed);
  };
  return () => {
    connection.ontrack = null;
    audio.pause();
    audio.srcObject = null;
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
