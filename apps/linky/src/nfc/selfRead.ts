import { sleep } from "@linky-fit/linky-core/utils/time";

/** How long after a write Android may still read the tag held to the phone. */
export const SELF_READ_MS = 4_000;

let justWritten: { readonly url: string } | null = null;

/** Right after a write Android reads the tag still held to the phone, which would open the user's own link. */
export const ignoreSelfRead = (url: string): void => {
  const written = { url: url.trim() };
  justWritten = written;
  void sleep(SELF_READ_MS).then(() => {
    if (justWritten === written) justWritten = null;
  });
};

export const isSelfRead = (url: string): boolean =>
  justWritten?.url === url.trim();
