import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, Dialog, IconButton, Row, Stack, Text } from "@linky-fit/ui";
import { useState, type ReactNode } from "react";
import { isCancelledShareError } from "../platform/fileExport";
import {
  saveAttachment,
  shareAttachment,
  type AttachmentExport,
} from "./useAttachmentActions";

export function AttachmentViewer({
  open,
  onClose,
  title,
  saveLabel,
  exported,
  errorText: externalError = null,
  children,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly saveLabel: string;
  readonly exported: AttachmentExport;
  readonly errorText?: string | null;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const [shareError, setShareError] = useState<string | null>(null);
  const error = shareError ?? externalError;
  const close = () => {
    setShareError(null);
    onClose();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && close()}
      title={title}
      hideTitle
      fullScreen
      testID="attachment-viewer"
      actions={
        <Stack gap="$sm" width="100%" maxWidth="$sheetWidth" alignSelf="center">
          {error ? (
            <Text
              variant="label"
              color="$dangerText"
              textAlign="center"
              role="status"
            >
              {error}
            </Text>
          ) : null}
          <Row gap="$sm">
            <Button
              variant="secondary"
              icon="Download"
              flex={1}
              onPress={() => void saveAttachment(exported)}
            >
              {saveLabel}
            </Button>
            <Button
              variant="secondary"
              icon="Share2"
              flex={1}
              onPress={() => {
                setShareError(null);
                void shareAttachment(exported).catch((e: unknown) => {
                  if (!isCancelledShareError(e))
                    setShareError(t("shareUnavailable"));
                });
              }}
            >
              {t("share")}
            </Button>
          </Row>
        </Stack>
      }
    >
      <Stack flex={1} minHeight={0} gap="$md">
        <Row width="100%" maxWidth="$contentWidth" alignSelf="center">
          <IconButton
            icon="ChevronLeft"
            accessibilityLabel={t("chatImageBackToChat")}
            onPress={close}
          />
        </Row>
        <Stack
          flex={1}
          minHeight={0}
          alignItems="center"
          justifyContent="center"
          overflow="hidden"
          onPress={close}
        >
          {children}
        </Stack>
      </Stack>
    </Dialog>
  );
}
