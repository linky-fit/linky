import { useAtom, useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector";
import {
  createScanSession,
  type ScanSession,
} from "@linky-fit/linky-core/lib/misc";
import { useTranslation } from "@linky-fit/linky-core/react/misc";
import { useOnchainTransfersShown } from "@linky-fit/linky-core/react/wallet";
import * as SSh from "@linky-fit/linky-core/state/shell";
import { onchainSendPrefillAtom } from "@linky-fit/linky-core/state/wallet";
import * as UI from "@linky-fit/ui";
import { usePathname } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  openTab,
  useCurrentRoute,
  useNavigate,
  useTabsAtBottom,
} from "../navigation/navigate";
import { useAppActive } from "../chat/openChat";
import { useSingleFlight } from "../wallet/hooks";
import { ScanCamera } from "./ScanCamera";
import {
  scanCameraAtom,
  type ScanCameras,
  scanOpeningAtom,
} from "./useScanner";
export function ScanButton({
  entryPoint,
}: {
  readonly entryPoint: SSh.ScanEntryPoint;
}) {
  const { t } = useTranslation();
  const commands = useAtomValue(SSh.scanCommandsAtom);
  return (
    <UI.IconButton
      icon="ScanLine"
      size="sm"
      variant="ghost"
      accessibilityLabel={t("scan")}
      testID="topbar-scan"
      disabled={commands === null}
      onPress={() => {
        const scan = commands?.read();
        if (entryPoint === "contacts") scan?.openScan();
        else if (entryPoint === "receive") scan?.openReceiveScan();
        else scan?.openWalletScan();
      }}
    />
  );
}
export function ScanSheet() {
  return useAtomValue(SSh.scanIsOpenAtom) ? <OpenScanSheet /> : null;
}
function OpenScanSheet() {
  const { t } = useTranslation();
  const { wide } = UI.useMedia();
  const tabsAtBottom = useTabsAtBottom();
  const { push } = useNavigate();
  const routeKind = useCurrentRoute()?.kind ?? null;
  const entryPoint = useAtomValue(SSh.scanEntryPointAtom);
  const opening = useAtomValue(scanOpeningAtom);
  const commands = useAtomValue(SSh.scanCommandsAtom);
  const [camera, setCamera] = useAtom(scanCameraAtom);
  const [diagnostics, setDiagnostics] = useAtom(SSh.scanDiagnosticsAtom);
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
    readonly icon: UI.IconName;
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
    <UI.Dialog
      open
      onOpenChange={(o) => {
        if (!o) close();
      }}
      title={title}
      closeLabel={t("close")}
      fullScreen={!wide}
      testID="scan-sheet"
    >
      <UI.Stack flex={1} minHeight={wide ? 360 : 0} gap="$md">
        <UI.MediaFrame accessibilityLabel={t("scanCameraPreview")} fill>
          <ScanCamera
            active={appActive}
            deviceId={camera.preferred}
            onCameras={onCameras}
            onCode={onCode}
          />
          {camera.ids.length > 1 ? (
            <UI.Stack position="absolute" right="$md" bottom="$md">
              <UI.Button
                variant="secondary"
                size="sm"
                icon="SwitchCamera"
                onPress={() => scan?.cycleScanCamera()}
              >
                {t("scanSwitchCamera")}
              </UI.Button>
            </UI.Stack>
          ) : null}
        </UI.MediaFrame>
        <UI.Stack
          gap="$sm"
          width="100%"
          maxWidth="$sheetWidth"
          alignSelf="center"
        >
          {animHeadline !== null || showDiag ? (
            <UI.Stack role="status" gap="$xs">
              {animHeadline !== null ? (
                <>
                  <UI.Progress value={frac} accessibilityLabel={animHeadline} />
                  <UI.Text variant="label" textAlign="center">
                    {animHeadline}
                  </UI.Text>
                </>
              ) : null}
              {showDiag ? (
                <UI.Text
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
                </UI.Text>
              ) : null}
            </UI.Stack>
          ) : null}
          {entryPoint === "send" ? (
            <UI.ListRow
              icon="Keyboard"
              title={t("manualPayOpen")}
              onPress={leaveTo({ kind: "manualPay" })}
              testID="scan-manual-pay"
            />
          ) : null}
          {entryPoint === "send" && onchainSendShown ? (
            <UI.ListRow
              icon="Bitcoin"
              title={t("onchainSendTitle")}
              onPress={() => {
                setOnchainSendPrefill(null);
                leaveTo({ kind: "onchainSend" })();
              }}
              testID="scan-onchain-send"
            />
          ) : null}
          <UI.Row gap="$sm" alignItems="stretch">
            {actions.map((a) => (
              <UI.OptionTile
                key={a.label}
                label={a.label}
                icon={a.icon}
                flex={1}
                onPress={a.onPress}
              />
            ))}
          </UI.Row>
        </UI.Stack>
      </UI.Stack>
    </UI.Dialog>
  );
}
