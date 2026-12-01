import type { StagedFile } from "../platform/stagedFile";

const sendingFiles = new Map<string, Promise<boolean>>();
const sendingChats = new Map<string, Promise<boolean>>();

/**
 * Sends `file` once: while its send runs, every other call gets the same
 * outcome instead of a second upload, from any screen that asks.
 */
export const sendFileOnce = (
  file: StagedFile,
  send: (file: StagedFile) => Promise<boolean>,
): Promise<boolean> => {
  const running = sendingFiles.get(file.id);
  if (running !== undefined) return running;
  const sending = send(file).finally(() => sendingFiles.delete(file.id));
  sendingFiles.set(file.id, sending);
  return sending;
};

/**
 * Sends a conversation's staged files in order, each once, removing each
 * as it is sent; it stops at the first that fails, which stays staged for
 * the user to send again or remove. A second call while one runs for the
 * same conversation waits for it instead of starting another pass.
 */
export const sendStagedFiles = (
  chatId: string,
  files: ReadonlyArray<StagedFile>,
  send: (file: StagedFile) => Promise<boolean>,
  sent: (file: StagedFile) => void,
): Promise<boolean> => {
  const running = sendingChats.get(chatId);
  if (running !== undefined) return running;
  const pass = (async () => {
    for (const file of files) {
      if (!(await sendFileOnce(file, send))) return false;
      sent(file);
    }
    return true;
  })().finally(() => sendingChats.delete(chatId));
  sendingChats.set(chatId, pass);
  return pass;
};
