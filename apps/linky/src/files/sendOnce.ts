import type { StagedFile } from "../platform/stagedFile";

const sendingFiles = new Map<string, Promise<boolean>>();
const sendingChats = new Map<string, Promise<boolean>>();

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
