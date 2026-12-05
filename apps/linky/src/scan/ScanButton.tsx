import { useAtomValue } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  scanCommandsAtom,
  type ScanEntryPoint,
} from "@linky-fit/linky-core/state/shell/scan";
import { IconButton } from "@linky-fit/ui";

/** The top bar's scan button; where it is decides what the scanner accepts, as in the Vite app. */
export function ScanButton({
  entryPoint,
}: {
  readonly entryPoint: ScanEntryPoint;
}) {
  const { t } = useTranslation();
  const commands = useAtomValue(scanCommandsAtom);
  return (
    <IconButton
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
