import { sleep } from "@linky-fit/linky-core/utils/time";

export const SELF_READ_MS = 4_000;
let justWritten: { readonly url: string } | null = null;

export const ignoreSelfRead = (url: string): void => {
  const written = { url: url.trim() };
  justWritten = written;
  void sleep(SELF_READ_MS).then(() => {
    if (justWritten === written) justWritten = null;
  });
};

export const isSelfRead = (url: string): boolean =>
  justWritten?.url === url.trim();
