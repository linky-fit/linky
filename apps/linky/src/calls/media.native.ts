export const voiceAvailable = () => false;
export const openVoiceMedia = async () => {
  throw new Error("WebRTC unavailable");
};
export const ring = () => undefined;
