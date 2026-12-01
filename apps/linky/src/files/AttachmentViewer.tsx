import type { IconName } from "@linky-fit/ui";
import { Button, Dialog, IconButton, Row, Stack, Text } from "@linky-fit/ui";
import type { ReactNode } from "react";

export interface ViewerAction {
  readonly icon: IconName;
  readonly label: string;
  readonly onPress: () => void;
}

interface AttachmentViewerProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** Names the dialog. */
  readonly title: string;
  readonly backLabel: string;
  readonly errorText: string | null;
  readonly actions: ReadonlyArray<ViewerAction>;
  readonly children: ReactNode;
}

/** The full-screen viewer of a private image or PDF, as the Vite app shows it. */
export function AttachmentViewer({
  open,
  onClose,
  title,
  backLabel,
  errorText,
  actions,
  children,
}: AttachmentViewerProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={title}
      hideTitle
      fullScreen
      testID="attachment-viewer"
      actions={
        <Stack gap="$sm" width="100%" maxWidth="$sheetWidth" alignSelf="center">
          {errorText ? (
            <Text
              variant="label"
              color="$dangerText"
              textAlign="center"
              role="status"
            >
              {errorText}
            </Text>
          ) : null}
          <Row gap="$sm">
            {actions.map((action) => (
              <Button
                key={action.label}
                variant="secondary"
                icon={action.icon}
                flex={1}
                onPress={action.onPress}
              >
                {action.label}
              </Button>
            ))}
          </Row>
        </Stack>
      }
    >
      <Stack flex={1} minHeight={0} gap="$md">
        <Row width="100%" maxWidth="$contentWidth" alignSelf="center">
          <IconButton
            icon="ChevronLeft"
            accessibilityLabel={backLabel}
            onPress={onClose}
          />
        </Row>
        <Stack
          flex={1}
          minHeight={0}
          alignItems="center"
          justifyContent="center"
          overflow="hidden"
          onPress={onClose}
        >
          {children}
        </Stack>
      </Stack>
    </Dialog>
  );
}
