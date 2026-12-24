import { useAtom, useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import type { IconName } from "@linky-fit/ui";
import {
  Button,
  Dialog,
  ListRow,
  LoadingState,
  MediaFrame,
  OptionTile,
  Progress,
  Row,
  Stack,
  Text,
  useMedia,
} from "@linky-fit/ui";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { parseNativeDeepLinkUrl } from "@linky-fit/linky-core/utils/deepLinks";
import {
  createScanSession,
  type ScanSession,
} from "@linky-fit/linky-core/lib/scanSession";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useOnchainTransfersShown } from "@linky-fit/linky-core/react/wallet/useOnchainTransfers";
import {
  scanCommandsAtom,
  scanDiagnosticsAtom,
  scanEntryPointAtom,
  scanIsOpenAtom,
} from "@linky-fit/linky-core/state/shell/scan";
import { onchainSendPrefillAtom } from "@linky-fit/linky-core/state/wallet/onchainTransfers";
import { usePathname } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  openTab,
  useCurrentRoute,
  useNavigate,
  useTabsAtBottom,
} from "../navigation/navigate";
import { useAppActive } from "../shell/useAppActive";
import { canReadNfc, cancelNfcRead, readNfcTag } from "../nfc/nfc";
import { ScanCamera } from "./ScanCamera";
import type { ScanCameras } from "./scanCameraProps";
import { scanOpeningAtom } from "./scanOpening";
import { scanCameraAtom, scanWorkingAtom } from "./scanState";
import { useSingleFlight } from "../wallet/useSingleFlight";

/** Enough of a value to recognise the format, short enough for one line, as in the Vite app. */
const SCAN_VALUE_PREVIEW_CHARS = 28;

interface ScanAction {
  readonly icon: IconName;
  readonly label: string;
  readonly onPress: () => void;
}

/** The scanner, over the screen it was opened on while it is open; the camera runs only while the app is in front. */
export function ScanSheet() {
  return useAtomValue(scanIsOpenAtom) ? <OpenScanSheet /> : null;
}

function OpenScanSheet() {
  const { t } = useTranslation();
  const { wide } = useMedia();
  const tabsAtBottom = useTabsAtBottom();
  const { push } = useNavigate();
  const routeKind = useCurrentRoute()?.kind ?? null;
  const entryPoint = useAtomValue(scanEntryPointAtom);
  const opening = useAtomValue(scanOpeningAtom);
  const commands = useAtomValue(scanCommandsAtom);
  const working = useAtomValue(scanWorkingAtom);
  const [camera, setCamera] = useAtom(scanCameraAtom);
  const [diagnostics, setDiagnostics] = useAtom(scanDiagnosticsAtom);
  const onchainSendShown = useOnchainTransfersShown();
  const setOnchainSendPrefill = useAtomSet(onchainSendPrefillAtom);
  const sessionRef = useRef<ScanSession | null>(null);
  useEffect(() => {
    const session = createScanSession();
    sessionRef.current = session;
    return session.close;
  }, []);
  const scan = commands?.read() ?? null;
  const appActive = useAppActive();
  const pathname = usePathname();
  const [openedOn] = useState(pathname);
  useEffect(() => {
    if (pathname !== openedOn) scan?.closeScan();
  }, [openedOn, pathname, scan]);

  const onCode = useCallback(
    async (value: string): Promise<boolean> => {
      const session = sessionRef.current;
      if (session === null) return false;
      const outcome = await session.receive(value);
      if (outcome._tag === "Ignored") return true;
      setDiagnostics((current) => ({
        ...current,
        reads: current.reads + 1,
        lastValue: value.trim().slice(0, SCAN_VALUE_PREVIEW_CHARS),
        animation:
          outcome._tag === "Collecting"
            ? { received: outcome.received, expected: outcome.expected }
            : outcome._tag === "Payload"
              ? null
              : (current.animation ?? { received: 0, expected: null }),
        lastRejection:
          outcome._tag === "Rejected" ? outcome.reason : current.lastRejection,
      }));
      if (outcome._tag !== "Payload") return false;
      await opening?.deliver(outcome.payload, "camera");
      return true;
    },
    [opening, setDiagnostics],
  );
  const onCameras = useCallback(
    (cameras: ScanCameras) =>
      setCamera((choice) => ({ ...choice, ...cameras })),
    [setCamera],
  );

  const close = () => {
    scan?.closeScan();
    if (entryPoint === "receive") openTab("wallet", tabsAtBottom);
  };
  const leaveTo = (destination: Parameters<typeof push>[0]) => () => {
    scan?.closeScan();
    if (routeKind !== destination.kind) push(destination);
  };
  const paste = useSingleFlight(async () => {
    await scan?.pasteScanValue();
  });
  const pushToast = usePushToast();
  const read = useSingleFlight(async () => {
    if (!opening) return;
    const result = await readNfcTag(t);
    const { status } = result;
    reportAppLog({
      tag: "nfc.read",
      summary: `NFC scan: ${status}`,
      payload: { status },
    });
    if (status === "cancelled") return;
    if (status !== "success") {
      if (!result.message) pushToast(t("nfcReadFailed"));
      return;
    }
    const text = parseNativeDeepLinkUrl(result.url)?.text;
    if (text?.startsWith("cashu:") || text?.startsWith("nostr:"))
      await opening.deliver(text, "nfc");
    else pushToast(t("nfcNoLink"));
  });
  useEffect(() => cancelNfcRead, [opening]);

  const title =
    entryPoint === "contacts"
      ? t("contactsScanContactQr")
      : entryPoint === "receive"
        ? t("walletReceive")
        : entryPoint === "send"
          ? t("walletSend")
          : t("scan");
  const animation = diagnostics.animation;
  const animationFraction =
    animation === null || animation.expected === null
      ? 0
      : animation.received / animation.expected;
  const animationHeadline =
    animation === null
      ? null
      : animation.expected === null
        ? t("scanAnimatedQrDetected")
        : t("scanAnimatedQrProgress")
            .replace("{received}", String(animation.received))
            .replace("{expected}", String(animation.expected))
            .replace("{percent}", String(Math.round(animationFraction * 100)));
  // What the camera decodes is developer information; an animation's progress is not.
  const showDiagnostics = getInspectorEmissionEnabled();

  const typeManually: ScanAction = {
    icon: "Keyboard",
    label: t("scanTypeManually"),
    onPress: leaveTo({ kind: "contactNew" }),
  };
  const pasteAction: ScanAction = {
    icon: "ClipboardPaste",
    label: t("paste"),
    onPress: () => void paste.run(),
  };
  const gallery: ScanAction = {
    icon: "Images",
    label: t("scanGallery"),
    onPress: () => scan?.onPickScanImage(),
  };
  const actions: readonly ScanAction[] =
    entryPoint === "contacts"
      ? [typeManually, pasteAction]
      : entryPoint === "receive"
        ? [
            pasteAction,
            {
              icon: "ArrowDownToLine",
              label: t("topupSetAmount"),
              onPress: leaveTo({ kind: "topup" }),
            },
            gallery,
          ]
        : entryPoint === "send"
          ? [
              pasteAction,
              {
                icon: "BadgePlus",
                label: t("cashuEmit"),
                onPress: leaveTo({ kind: "cashuTokenEmit" }),
              },
              gallery,
            ]
          : [pasteAction, gallery];

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={title}
      closeLabel={t("close")}
      fullScreen={!wide}
      testID="scan-sheet"
    >
      <Stack flex={1} minHeight={wide ? 360 : 0} gap="$md">
        <MediaFrame accessibilityLabel={t("scanCameraPreview")} fill>
          <ScanCamera
            active={appActive && !read.busy}
            deviceId={camera.preferred}
            onCameras={onCameras}
            onCode={onCode}
          />
          {camera.ids.length > 1 ? (
            <Stack position="absolute" right="$md" bottom="$md">
              <Button
                variant="secondary"
                size="sm"
                icon="SwitchCamera"
                onPress={() => scan?.cycleScanCamera()}
              >
                {t("scanSwitchCamera")}
              </Button>
            </Stack>
          ) : null}
        </MediaFrame>
        <Stack gap="$sm" width="100%" maxWidth="$sheetWidth" alignSelf="center">
          {animationHeadline === null && !showDiagnostics ? null : (
            <Stack role="status" gap="$xs">
              {animationHeadline === null ? null : (
                <>
                  <Progress
                    value={animationFraction}
                    accessibilityLabel={animationHeadline}
                  />
                  <Text variant="label" textAlign="center">
                    {animationHeadline}
                  </Text>
                </>
              )}
              {showDiagnostics ? (
                <Text
                  variant="caption"
                  mono
                  color="$colorMuted"
                  textAlign="center"
                >
                  {t("scanDiagnosticsReads").replace(
                    "{reads}",
                    String(diagnostics.reads),
                  )}
                  {diagnostics.lastValue ? ` · ${diagnostics.lastValue}…` : ""}
                  {diagnostics.lastRejection
                    ? ` · ${diagnostics.lastRejection}`
                    : ""}
                </Text>
              ) : null}
            </Stack>
          )}
          {working || read.busy ? (
            <LoadingState label={t("loading")} />
          ) : (
            <>
              {entryPoint === "send" ? (
                <ListRow
                  icon="Keyboard"
                  title={t("manualPayOpen")}
                  onPress={leaveTo({ kind: "manualPay" })}
                  testID="scan-manual-pay"
                />
              ) : null}
              {entryPoint === "send" && onchainSendShown ? (
                <ListRow
                  icon="Bitcoin"
                  title={t("onchainSendTitle")}
                  onPress={() => {
                    setOnchainSendPrefill(null);
                    leaveTo({ kind: "onchainSend" })();
                  }}
                  testID="scan-onchain-send"
                />
              ) : null}
              {canReadNfc() && (
                <ListRow
                  icon="Radio"
                  title={t("scanNfc")}
                  onPress={() => void read.run()}
                  testID="scan-nfc"
                />
              )}
              <Row gap="$sm" alignItems="stretch">
                {actions.map((action) => (
                  <OptionTile
                    key={action.label}
                    label={action.label}
                    icon={action.icon}
                    flex={1}
                    onPress={action.onPress}
                  />
                ))}
              </Row>
            </>
          )}
        </Stack>
      </Stack>
    </Dialog>
  );
}
