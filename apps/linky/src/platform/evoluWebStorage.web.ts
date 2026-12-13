import {
  safeSessionStorageGet,
  safeSessionStorageSet,
} from "./browserStorage.web";

const KEY = "linky.in_memory_session.v1";
export type OpfsProbeIssue = "unavailable" | "stalled";

let inMemory = false;

export const enableInMemoryEvoluStorageForSession = (): void => {
  inMemory = true;
  safeSessionStorageSet(KEY, "1");
};
export const shouldUseInMemoryEvoluStorage = (): boolean => inMemory;

export const prepareEvoluWebStorage = async ({
  requestInMemoryConsent,
}: {
  requestInMemoryConsent: (issue: OpfsProbeIssue) => Promise<void>;
}): Promise<void> => {
  inMemory = safeSessionStorageGet(KEY) === "1";
  if (inMemory) return;
  const probe =
    typeof navigator === "undefined"
      ? Promise.resolve(true)
      : navigator.storage?.getDirectory
        ? navigator.storage.getDirectory().then(
            () => true,
            () => false,
          )
        : Promise.resolve(false);
  let t: ReturnType<typeof globalThis.setTimeout> | null = null;
  const issue = await Promise.race([
    probe.then((ok): OpfsProbeIssue | null => (ok ? null : "unavailable")),
    new Promise<OpfsProbeIssue>(
      (r) => (t = globalThis.setTimeout(() => r("stalled"), 3_000)),
    ),
  ]);
  if (t !== null) globalThis.clearTimeout(t);
  if (!issue) return;
  if (
    await Promise.race([
      requestInMemoryConsent(issue).then(() => true),
      new Promise<boolean>((r) => void probe.then((ok) => ok && r(false))),
    ])
  )
    enableInMemoryEvoluStorageForSession();
};

export const hasEvolu7Database = (name: string): Promise<boolean> =>
  navigator.storage
    .getDirectory()
    .then((d) => d.getDirectoryHandle(`.${name}`))
    .then(
      () => true,
      () => false,
    );
