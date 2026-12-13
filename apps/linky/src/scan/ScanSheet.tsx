import { useAtom, useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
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
import {
  Button,
  Dialog,
  ListRow,
  MediaFrame,
  OptionTile,
  Progress,
  Row,
  Stack,
  Text,
  useMedia,
  type IconName,
} from "@linky-fit/ui";
import { usePathname } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  openTab,
  useCurrentRoute,
  useNavigate,
  useTabsAtBottom,
} from "../navigation/navigate";
import { useAppActive } from "../shell/useAppActive";
import { useSingleFlight } from "../wallet/useSingleFlight";
import { ScanCamera } from "./ScanCamera";
import {
  scanCameraAtom,
  scanOpeningAtom,
  type ScanCameras,
} from "./useScanner";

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
  const [camera, setCamera] = useAtom(scanCameraAtom);
  const [diagnostics, setDiagnostics] = useAtom(scanDiagnosticsAtom);
  const onchainSendShown = useOnchainTransfersShown();
  const setOnchainSendPrefill = useAtomSet(onchainSendPrefillAtom);
  const sessionRef = useRef<ScanSession | null>(null);
  useEffect(() => {
    const s = createScanSession();
    sessionRef.current = s;
    return s.close;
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
      setDiagnostics((cur) => ({
        ...cur,
        reads: cur.reads + 1,
        lastValue: value.trim().slice(0, 28),
        animation:
          outcome._tag === "Collecting"
            ? { received: outcome.received, expected: outcome.expected }
            : outcome._tag === "Payload"
              ? null
              : (cur.animation ?? { received: 0, expected: null }),
        lastRejection:
          outcome._tag === "Rejected" ? outcome.reason : cur.lastRejection,
      }));
      if (outcome._tag !== "Payload") return false;
      await opening?.deliver(outcome.payload, "camera");
      return true;
    },
    [opening, setDiagnostics],
  );
  const onCameras = useCallback(
    (c: ScanCameras) => setCamera((cur) => ({ ...cur, ...c })),
    [setCamera],
  );
  const close = () => {
    scan?.closeScan();
    if (entryPoint === "receive") openTab("wallet", tabsAtBottom);
  };
  const leaveTo = (dest: Parameters<typeof push>[0]) => () => {
    scan?.closeScan();
    if (routeKind !== dest.kind) push(dest);
  };
  const paste = useSingleFlight(async () => {
    await scan?.pasteScanValue();
  });

  const title =
    entryPoint === "contacts"
      ? t("contactsScanContactQr")
      : entryPoint === "receive"
        ? t("walletReceive")
        : entryPoint === "send"
          ? t("walletSend")
          : t("scan");
  const anim = diagnostics.animation;
  const frac =
    anim === null || anim.expected === null ? 0 : anim.received / anim.expected;
  const animHeadline =
    anim === null
      ? null
      : anim.expected === null
        ? t("scanAnimatedQrDetected")
        : t("scanAnimatedQrProgress")
            .replace("{received}", String(anim.received))
            .replace("{expected}", String(anim.expected))
            .replace("{percent}", String(Math.round(frac * 100)));
  const showDiag = getInspectorEmissionEnabled();

  type ScanAction = {
    readonly icon: IconName;
    readonly label: string;
    readonly onPress: () => void;
  };
  const pasteAct: ScanAction = {
    icon: "ClipboardPaste",
    label: t("paste"),
    onPress: () => void paste.run(),
  };
  const galleryAct: ScanAction = {
    icon: "Images",
    label: t("scanGallery"),
    onPress: () => scan?.onPickScanImage(),
  };
  const actions: readonly ScanAction[] =
    entryPoint === "contacts"
      ? [
          {
            icon: "Keyboard",
            label: t("scanTypeManually"),
            onPress: leaveTo({ kind: "contactNew" }),
          },
          pasteAct,
        ]
      : entryPoint === "receive"
        ? [
            pasteAct,
            {
              icon: "ArrowDownToLine",
              label: t("topupSetAmount"),
              onPress: leaveTo({ kind: "topup" }),
            },
            galleryAct,
          ]
        : entryPoint === "send"
          ? [
              pasteAct,
              {
                icon: "BadgePlus",
                label: t("cashuEmit"),
                onPress: leaveTo({ kind: "cashuTokenEmit" }),
              },
              galleryAct,
            ]
          : [pasteAct, galleryAct];

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) close();
      }}
      title={title}
      closeLabel={t("close")}
      fullScreen={!wide}
      testID="scan-sheet"
    >
      <Stack flex={1} minHeight={wide ? 360 : 0} gap="$md">
        <MediaFrame accessibilityLabel={t("scanCameraPreview")} fill>
          <ScanCamera
            active={appActive}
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
          {animHeadline !== null || showDiag ? (
            <Stack role="status" gap="$xs">
              {animHeadline !== null ? (
                <>
                  <Progress value={frac} accessibilityLabel={animHeadline} />
                  <Text variant="label" textAlign="center">
                    {animHeadline}
                  </Text>
                </>
              ) : null}
              {showDiag ? (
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
          ) : null}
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
          <Row gap="$sm" alignItems="stretch">
            {actions.map((a) => (
              <OptionTile
                key={a.label}
                label={a.label}
                icon={a.icon}
                flex={1}
                onPress={a.onPress}
              />
            ))}
          </Row>
        </Stack>
      </Stack>
    </Dialog>
  );
}
