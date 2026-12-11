import type { CashuOperationId } from "@linky-fit/linksync";
import { useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import type { InspectorRow } from "@linky-fit/linky-core/inspector/inspector";
import {
  usePushToast,
  useTranslation,
} from "@linky-fit/linky-core/react/shell";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { buildCashuDeepLink } from "@linky-fit/linky-core/utils/deepLinks";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  cancelNfcWrite,
  onNfcWriteArmed,
  writeNfcUri,
  type NfcWriteStatus,
} from "./nfc";
import { NfcWriteDialog, type NfcWriteKind } from "./NfcWriteDialog";
import { ignoreSelfRead } from "./selfRead";

const SUCCESS_TOASTS: Record<NfcWriteKind, I18nKey> = {
  profile: "nfcWriteProfileSuccess",
  token: "nfcWriteTokenSuccess",
};

const FAILURE_TOASTS: Record<Exclude<NfcWriteStatus, "success">, I18nKey> = {
  unsupported: "nfcWriteUnsupported",
  disabled: "nfcWriteDisabled",
  busy: "nfcWriteBusy",
  cancelled: "nfcWriteCancelled",
  error: "nfcWriteFailed",
};

/**
 * Writes a link to an NFC tag and reports the outcome as a toast; `write`
 * resolves true once the tag holds the link. `dialog` is Android's waiting
 * dialog, whose Cancel, like leaving the screen, cancels the write silently.
 */
export const useNfcWrite = (kind: NfcWriteKind) => {
  const pushToast = usePushToast();
  const { t } = useTranslation();
  const [waiting, setWaiting] = useState(false);
  const pending = useRef(false);
  const cancelledByUs = useRef(false);

  const cancel = useCallback(() => {
    cancelledByUs.current = true;
    setWaiting(false);
    cancelNfcWrite();
  }, []);

  useEffect(
    () => () => {
      if (pending.current) cancel();
    },
    [cancel],
  );

  const write = useCallback(
    async (url: string, links: InspectorRow["links"] = {}) => {
      if (pending.current) return false;
      pending.current = true;
      cancelledByUs.current = false;
      const stopListening = onNfcWriteArmed(() => setWaiting(true));
      const { status, message } = await writeNfcUri(url);
      stopListening();
      pending.current = false;
      setWaiting(false);
      reportAppLog({
        tag: "nfc.written",
        summary: `NFC ${kind} write: ${status}`,
        links,
        payload: { kind, status },
      });
      if (status === "success") {
        ignoreSelfRead(url);
        pushToast(t(SUCCESS_TOASTS[kind]));
        return true;
      }
      if (status === "cancelled" && cancelledByUs.current) return false;
      const detail = status === "error" ? message?.trim() : undefined;
      const text = t(FAILURE_TOASTS[status]);
      pushToast(detail ? `${text}: ${detail}` : text);
      return false;
    },
    [kind, pushToast, t],
  );

  const dialog = (
    <NfcWriteDialog kind={kind} open={waiting} onCancel={cancel} />
  );
  return { write, dialog };
};

/** Writes the user's npub as `nostr://<npub>`. */
export const useWriteProfileToNfc = () => {
  const { write, dialog } = useNfcWrite("profile");
  const currentNpub = useAtomValue(currentNpubAtom);
  const pushToast = usePushToast();
  const { t } = useTranslation();
  const writeProfile = useCallback(async () => {
    const npub = normalizeNpubIdentifier(currentNpub ?? "");
    if (npub) await write(`nostr://${npub}`);
    else pushToast(t("profileMissingNpub"));
  }, [currentNpub, pushToast, t, write]);
  return { writeProfile, dialog };
};

/** Writes an open send's token as a `cashu://` link; the token counts as on NFC only once a tag holds it. */
export const useWriteTokenToNfc = (
  markExternalized: (id: CashuOperationId) => Promise<boolean>,
) => {
  const { write, dialog } = useNfcWrite("token");
  const pushToast = usePushToast();
  const { t } = useTranslation();
  const writeToken = useCallback(
    async (id: CashuOperationId, tokenText: string) => {
      const link = buildCashuDeepLink(tokenText.trim());
      if (link === null) pushToast(t("cashuInvalid"));
      else if (await write(link, { operation: id })) await markExternalized(id);
    },
    [markExternalized, pushToast, t, write],
  );
  return { writeToken, dialog };
};
