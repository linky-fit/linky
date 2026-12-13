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
import { Button, Dialog, Icon, Stack, Text } from "@linky-fit/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  cancelNfcWrite,
  onNfcWriteArmed,
  writeNfcUri,
  type NfcWriteStatus,
} from "./nfc";
import { ignoreSelfRead } from "./selfRead";

type NfcWriteKind = "profile" | "token";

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
      const stop = onNfcWriteArmed(() => setWaiting(true));
      const { status, message } = await writeNfcUri(url);
      stop();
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
    <Dialog
      open={waiting}
      onOpenChange={(next) => {
        if (!next) cancel();
      }}
      title={t("nfcWriteReadyTitle")}
      description={t("nfcWriteReadySubtitle")}
      actions={
        <Button variant="secondary" onPress={cancel}>
          {t("payCancel")}
        </Button>
      }
    >
      <Stack paddingVertical="$xxl">
        <Stack
          aria-hidden
          width="$qr"
          height="$qr"
          alignSelf="center"
          alignItems="center"
          justifyContent="center"
          borderRadius="$pill"
          backgroundColor="$infoSoft"
        >
          <Stack
            width="$controlLg"
            height="$hero"
            padding="$sm"
            borderRadius="$card"
            backgroundColor="$background"
          >
            <Stack flex={1} borderRadius="$sm" backgroundColor="$infoSoft" />
          </Stack>
          <Stack position="absolute">
            <Icon name="Radio" size="xl" color="$info" />
          </Stack>
        </Stack>
      </Stack>
      <Stack alignItems="center" gap="$sm" paddingBottom="$lg">
        <Text eyebrow color="$infoText" textAlign="center">
          {t(
            kind === "profile" ? "nfcWriteProfileLabel" : "nfcWriteTokenLabel",
          )}
        </Text>
        <Text color="$colorMuted" textAlign="center">
          {t(
            kind === "profile"
              ? "nfcWriteReadyProfileBody"
              : "nfcWriteReadyTokenBody",
          )}
        </Text>
      </Stack>
    </Dialog>
  );
  return { write, dialog };
};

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
