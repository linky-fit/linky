import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import * as Insp from "@linky-fit/linky-core/inspector";
import * as LC from "@linky-fit/linky-core/lib/chat";
import * as RM from "@linky-fit/linky-core/react/misc";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session";
import { decodeBase64Url } from "@linky-fit/linky-core/utils";
import { Option } from "effect";
import { Atom } from "effect/reactivity";
import * as R from "react";
import * as Files from "../platform/files";
import type { StagedFile } from "../platform/platformShared";
export const DECRYPTED_BYTES_KEPT = 16 * 1024 * 1024;
export const imageReferenceKey = (s: LC.PrivateImageSource): string =>
  JSON.stringify([
    s.url,
    s.encryptedSha256,
    s.encryptedSize,
    s.storageEncoding,
    s.key,
    s.nonce,
    s.originalSha256,
    s.fileType,
  ]);
export const makeDecryptedImageCache = (
  decrypt: (source: LC.PrivateImageSource) => Promise<string>,
  maxBytes: number,
  maxConcurrent = 2,
) => {
  const entries = new Map<
    string,
    { loading: Promise<string>; bytes: number }
  >();
  const pending: Array<() => void> = [];
  let active = 0;
  let total = 0;
  const drain = () => {
    while (active < maxConcurrent && pending.length > 0) {
      active += 1;
      pending.shift()?.();
    }
  };
  const enqueue = (s: LC.PrivateImageSource) =>
    new Promise<string>((resolve, reject) => {
      pending.push(() =>
        decrypt(s)
          .then(resolve, reject)
          .finally(() => {
            active -= 1;
            if (pending.length > 0) setTimeout(drain, 0);
          }),
      );
      drain();
    });
  return {
    load: (source: LC.PrivateImageSource): Promise<string> => {
      const key = imageReferenceKey(source);
      const known = entries.get(key);
      if (known) {
        entries.delete(key);
        entries.set(key, known);
        return known.loading;
      }
      const entry = { loading: enqueue(source), bytes: 0 };
      entries.set(key, entry);
      entry.loading.then(
        (uri) => {
          if (entries.get(key) !== entry) return;
          entry.bytes = uri.length;
          total += entry.bytes;
          for (const [k, e] of entries) {
            if (total <= maxBytes) break;
            entries.delete(k);
            total -= e.bytes;
          }
        },
        () => entries.get(key) === entry && entries.delete(key),
      );
      return entry.loading;
    },
    clear: () => {
      entries.clear();
      total = 0;
    },
  };
};
export const decryptedImagesAtom = Atom.keepAlive(
  Atom.make((get) => {
    get(currentPubkeyAtom);
    const cache = makeDecryptedImageCache(
      LC.decryptPrivateImageDataUri,
      DECRYPTED_BYTES_KEPT,
    );
    get.addFinalizer(cache.clear);
    return cache;
  }),
);
const sendingFiles = new Map<string, Promise<boolean>>();
const sendingChats = new Map<string, Promise<boolean>>();
const runOnce = (
  map: Map<string, Promise<boolean>>,
  key: string,
  work: () => Promise<boolean>,
): Promise<boolean> => {
  const cur = map.get(key);
  if (cur !== undefined) return cur;
  const next = work().finally(() => map.delete(key));
  map.set(key, next);
  return next;
};
export const sendFileOnce = (
  file: StagedFile,
  send: (file: StagedFile) => Promise<boolean>,
) => runOnce(sendingFiles, file.id, () => send(file));
export const sendStagedFiles = (
  chatId: string,
  files: ReadonlyArray<StagedFile>,
  send: (file: StagedFile) => Promise<boolean>,
  sent: (file: StagedFile) => void,
) =>
  runOnce(sendingChats, chatId, async () => {
    for (const file of files) {
      if (!(await sendFileOnce(file, send))) return false;
      sent(file);
    }
    return true;
  });
type ByChat = Readonly<Record<string, ReadonlyArray<StagedFile>>>;
type OwnedStaged = { owner: string | null; byChat: ByChat };
const stagedAttachmentsAtom = Atom.keepAlive(
  Atom.writable(
    (get): OwnedStaged => {
      const owner = get(currentPubkeyAtom);
      const cur = Option.getOrNull(get.self<OwnedStaged>());
      return cur?.owner === owner ? cur : { owner, byChat: {} };
    },
    (ctx, byChat: ByChat) =>
      ctx.setSelf({ owner: ctx.get(currentPubkeyAtom), byChat }),
  ),
);
const none: ReadonlyArray<StagedFile> = [];
export const useStagedAttachments = (chatId: string) => {
  const { t } = RM.useTranslation();
  const setStatus = RM.useSetStatus();
  const registry = R.useContext(RegistryContext);
  const files = useAtomValue(stagedAttachmentsAtom).byChat[chatId] ?? none;
  const update = R.useCallback(
    (change: (l: ReadonlyArray<StagedFile>) => ReadonlyArray<StagedFile>) => {
      const { byChat } = registry.get(stagedAttachmentsAtom);
      const next = { ...byChat, [chatId]: change(byChat[chatId] ?? none) };
      registry.set(
        stagedAttachmentsAtom,
        Object.fromEntries(
          Object.entries(next).filter(([, l]) => l.length > 0),
        ),
      );
    },
    [chatId, registry],
  );
  const add = R.useCallback(
    (picked: ReadonlyArray<StagedFile>) => {
      const accepted = picked.filter((f) => {
        const rej = LC.getChatAttachmentRejection(f);
        if (rej === null) return true;
        setStatus(t(rej));
        Files.releaseStagedFile(f);
        return false;
      });
      if (accepted.length > 0) update((cur) => [...cur, ...accepted]);
    },
    [setStatus, t, update],
  );
  const remove = R.useCallback(
    (file: StagedFile) => {
      Files.releaseStagedFile(file);
      update((cur) => cur.filter((c) => c !== file));
    },
    [update],
  );
  return R.useMemo(() => ({ files, add, remove }), [add, files, remove]);
};
type Loaded =
  | { readonly key: string; readonly uri: string }
  | { readonly key: string; readonly failed: true };
export const useDecryptedUri = (source: LC.PrivateImageSource, load = true) => {
  const key = imageReferenceKey(source);
  const latest = RM.useLatest(source);
  const cache = useAtomValue(decryptedImagesAtom);
  const [loaded, setLoaded] = R.useState<Loaded | null>(null);
  R.useEffect(() => {
    if (!load) return;
    let cancelled = false;
    cache.load(latest.current).then(
      (uri) => !cancelled && setLoaded({ key, uri }),
      () => !cancelled && setLoaded({ key, failed: true }),
    );
    return () => {
      cancelled = true;
    };
  }, [cache, key, latest, load]);
  return loaded?.key === key ? loaded : null;
};
export interface AttachmentExport {
  readonly dataUri: string;
  readonly fileType: string;
  readonly fileName?: string | undefined;
  readonly rumorId: string | null;
  readonly title: string;
}
const SUMMARIES = {
  Saved: "Chat file saved as a file",
  Shared: "Chat file shared via the system share sheet",
  ShareFailed: "System share of a chat file failed",
} as const;
const report = (
  ev: keyof typeof SUMMARIES,
  { fileType, rumorId }: AttachmentExport,
  size: number,
) =>
  Insp.getInspectorEmissionEnabled() &&
  Insp.reportAppLog({
    tag: `${LC.isPdfFileType(fileType) ? "ChatFile" : "ChatImage"}${ev}`,
    summary: SUMMARIES[ev],
    links: rumorId ? { rumor: rumorId } : {},
    payload: { fileType, size },
  });
const fileOf = (a: AttachmentExport) => ({
  bytes:
    decodeBase64Url(a.dataUri.slice(a.dataUri.indexOf(",") + 1)) ??
    new Uint8Array(),
  fileName: LC.privateFileExportName(a.fileType, a.fileName),
  type: a.fileType,
  title: a.title,
});
export const saveAttachment = async (a: AttachmentExport) => {
  const file = fileOf(a);
  await Files.saveFile(file);
  report(
    typeof document !== "undefined" ? "Saved" : "Shared",
    a,
    file.bytes.length,
  );
};
export const shareAttachment = async (a: AttachmentExport) => {
  const file = fileOf(a);
  try {
    await Files.shareFile(file);
  } catch (e) {
    if (!Files.isCancelledShareError(e))
      report("ShareFailed", a, file.bytes.length);
    throw e;
  }
  report("Shared", a, file.bytes.length);
};
export const useAttachmentActions = (
  payload: LC.PrivateImageMessagePayload,
  rumorId: string | null,
) => {
  const { t } = RM.useTranslation();
  const dec = useDecryptedUri(payload);
  if (dec === null || !("uri" in dec)) return null;
  const pdf = LC.isPrivatePdfPayload(payload);
  const exported: AttachmentExport = {
    dataUri: dec.uri,
    fileType: payload.fileType,
    fileName: payload.fileName,
    rumorId,
    title: t(pdf ? "chatPdfMessage" : "chatImageMessage"),
  };
  return {
    canShare: Files.canShareFiles(),
    saveLabel: t(pdf ? "chatPdfSave" : "chatImageSave"),
    onSave: () => void saveAttachment(exported),
    onShare: () =>
      void shareAttachment(exported).catch((e: unknown) => {
        if (!Files.isCancelledShareError(e)) void saveAttachment(exported);
      }),
  };
};
