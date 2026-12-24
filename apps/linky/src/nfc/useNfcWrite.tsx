import { Button, Dialog } from "@linky-fit/ui";
import type { CashuOperationId } from "@linky-fit/linksync";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import type { InspectorRow } from "@linky-fit/linky-core/inspector/inspector";
import {
  usePushToast,
  useTranslation,
} from "@linky-fit/linky-core/react/shell";
import { buildCashuDeepLink } from "@linky-fit/linky-core/utils/deepLinks";
import { buildNfcProfileUrl } from "@linky-fit/linky-core/utils/profileShareUrl";
import { Platform } from "react-native";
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

const useNfcWrite = (kind: NfcWriteKind) => {
  const pushToast = usePushToast();
  const { t } = useTranslation();
  const [scan, setScan] = useState<"first" | "replace" | null>(null);
  const [occupied, setOccupied] = useState(false);
  const answer = useRef<((replace: boolean) => void) | null>(null);
  const pending = useRef(false);
  const cancelledByUs = useRef(false);

  const cancel = useCallback(() => {
    cancelledByUs.current = true;
    setScan(null);
    if (answer.current) answer.current(false);
    else cancelNfcWrite();
  }, []);

  useEffect(
    () => () => {
      if (pending.current) cancel();
    },
    [cancel],
  );

  const write = useCallback(
    async (
      url: string,
      links: InspectorRow["links"] = {},
      tooSmall?: (capacity: number) => void,
    ) => {
      if (pending.current) return false;
      pending.current = true;
      cancelledByUs.current = false;
      let replacing: string | null = null;
      try {
        while (!cancelledByUs.current) {
          const stopListening = onNfcWriteArmed(() =>
            setScan(replacing ? "replace" : "first"),
          );
          const result = await writeNfcUri(url, replacing, t);
          stopListening();
          setScan(null);
          const { status } = result;
          reportAppLog({
            tag: "nfc.written",
            summary: `NFC ${kind} write: ${status}`,
            links,
            payload: { kind, status, replacing: replacing !== null },
          });
          if (status === "success") {
            ignoreSelfRead(url);
            if (Platform.OS !== "ios") pushToast(t(SUCCESS_TOASTS[kind]));
            return true;
          }
          if (cancelledByUs.current) return false;
          if (status === "occupied") {
            const confirmed = await new Promise<boolean>((resolve) => {
              answer.current = resolve;
              setOccupied(true);
            });
            answer.current = null;
            setOccupied(false);
            if (!confirmed) return false;
            replacing = result.fingerprint;
            continue;
          }
          if (status === "tooSmall") {
            if (tooSmall) tooSmall(result.capacity);
            else pushToast(t("nfcLargerTag"));
            return false;
          }
          if (
            Platform.OS === "ios" &&
            (status === "cancelled" || result.message)
          )
            return false;
          const detail =
            status === "error" ? result.message?.trim() : undefined;
          const text = t(FAILURE_TOASTS[status]);
          pushToast(detail ? `${text}: ${detail}` : text);
          return false;
        }
        return false;
      } finally {
        pending.current = false;
      }
    },
    [kind, pushToast, t],
  );

  const dialog = (
    <>
      <NfcWriteDialog
        kind={kind}
        open={scan !== null}
        replacing={scan === "replace"}
        onCancel={cancel}
      />
      <Dialog
        open={occupied}
        onOpenChange={(open) => {
          if (!open) answer.current?.(false);
        }}
        title={t("nfcReplaceTitle")}
        description={t("nfcWriteReplacesAll")}
        actions={
          <>
            <Button variant="danger" onPress={() => answer.current?.(true)}>
              {t("nfcReplace")}
            </Button>
            <Button variant="secondary" onPress={() => answer.current?.(false)}>
              {t("payCancel")}
            </Button>
          </>
        }
      />
    </>
  );
  return { write, dialog };
};

export const useWriteProfileToNfc = () => {
  const { write, dialog } = useNfcWrite("profile");
  return {
    writeProfile: (npub: string) => write(buildNfcProfileUrl(npub)),
    dialog,
  };
};

/** Writes an open send's token as a `cashu://` link; the token counts as on NFC only once a tag holds it. */
export const useWriteTokenToNfc = (
  markExternalized: (id: CashuOperationId) => Promise<boolean>,
) => {
  const { write, dialog } = useNfcWrite("token");
  const pushToast = usePushToast();
  const { t } = useTranslation();
  const writeToken = useCallback(
    async (
      id: CashuOperationId,
      tokenText: string,
      tooSmall?: (capacity: number) => void,
      alreadyWritten = false,
    ) => {
      const link = buildCashuDeepLink(tokenText.trim());
      if (link === null) pushToast(t("cashuInvalid"));
      else if (
        (await write(link, { operation: id }, tooSmall)) &&
        !alreadyWritten
      )
        await markExternalized(id);
    },
    [markExternalized, pushToast, t, write],
  );
  return { writeToken, dialog };
};
