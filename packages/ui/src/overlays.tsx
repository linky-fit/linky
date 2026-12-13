import { useEffect, useState, type ReactNode } from "react";
import { BackHandler } from "react-native";
import {
  Dialog as TamaguiDialog,
  isWeb,
  useMedia,
  VisuallyHidden,
  type GetProps,
} from "tamagui";
import { IconButton } from "./controls";
import { Row, ScrollList, Stack } from "./layout";
import { SafeAreaEdges } from "./safe-area-edges";
import { textVariant } from "./styles";
import { enterScale, shadow, space } from "./tokens";

const fade = { opacity: 0 } as const;
const pop = { opacity: 0, scale: enterScale.subtle } as const;
const rise = { opacity: 0, y: space.huge } as const;

const placements = {
  center: {
    portal: { padding: "$xxl" },
    content: {
      enterStyle: pop,
      exitStyle: pop,
      gap: "$md",
      padding: "$xl",
      width: "$sheetWidth",
      maxWidth: "100%",
      borderWidth: 0,
      borderRadius: "$card",
      backgroundColor: "$surface",
      boxShadow: shadow.floating,
    },
  },
  fullScreen: {
    portal: { padding: "$none" },
    content: {
      enterStyle: fade,
      exitStyle: fade,
      gap: "$md",
      padding: "$xl",
      width: "100%",
      height: "100%",
      borderWidth: 0,
      borderRadius: "$none",
      backgroundColor: "$background",
    },
  },
  bottom: {
    portal: {
      paddingTop: "$huge",
      paddingHorizontal: "$none",
      paddingBottom: "$none",
      justifyContent: "flex-end",
    },
    content: {
      enterStyle: rise,
      exitStyle: rise,
      gap: "$sm",
      paddingHorizontal: "$xl",
      paddingTop: "$md",
      paddingBottom: "$xxl",
      width: "100%",
      maxWidth: "$sheetWidth",
      borderTopLeftRadius: "$sheet",
      borderTopRightRadius: "$sheet",
      backgroundColor: "$surface",
      boxShadow: shadow.floating,
    },
  },
} as const;

const focusOutsideDialogs = () => {
  if (!isWeb) return null;
  const el = document.activeElement;
  return el instanceof HTMLElement &&
    el !== document.body &&
    !el.closest("dialog, [role=dialog]")
    ? el
    : null;
};

type DialogBehavior = Pick<
  GetProps<typeof TamaguiDialog.Content>,
  "tabIndex" | "onOpenAutoFocus" | "onCloseAutoFocus"
>;

function useDialogBehavior(
  open: boolean,
  onOpenChange: (open: boolean) => void,
): DialogBehavior {
  const [opener, setOpener] = useState(() =>
    open ? focusOutsideDialogs() : null,
  );
  const [wasOpen, setWasOpen] = useState(open);
  if (isWeb && open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpener(focusOutsideDialogs());
  }
  useEffect(() => {
    if (isWeb || !open) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onOpenChange(false);
      return true;
    });
    return () => sub.remove();
  }, [open, onOpenChange]);
  if (!isWeb) return {};
  return {
    tabIndex: -1,
    onOpenAutoFocus: (e) => {
      e.preventDefault();
      if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus();
    },
    onCloseAutoFocus: (e) => {
      e.preventDefault();
      if (!focusOutsideDialogs()) opener?.focus();
    },
  };
}

function Modal(p: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  placement: keyof typeof placements;
  described: boolean;
  testID?: string | undefined;
  children: ReactNode;
}) {
  const behavior = useDialogBehavior(p.open, p.onOpenChange);
  const s = placements[p.placement];
  return (
    <TamaguiDialog modal open={p.open} onOpenChange={p.onOpenChange}>
      <TamaguiDialog.Portal {...s.portal} zIndex="$overlay">
        <TamaguiDialog.Overlay
          key="overlay"
          backgroundColor="$scrim"
          transition="fast"
          enterStyle={fade}
          exitStyle={fade}
          onPress={() => p.onOpenChange(false)}
        />
        <TamaguiDialog.Content
          key="content"
          {...behavior}
          {...s.content}
          {...(p.described ? {} : { "aria-describedby": undefined })}
          testID={p.testID}
          transition="base"
          maxHeight="100%"
        >
          {p.children}
        </TamaguiDialog.Content>
      </TamaguiDialog.Portal>
    </TamaguiDialog>
  );
}

const useEverOpened = (open: boolean) => {
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  return seen;
};

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  hideTitle?: boolean | undefined;
  description?: string | undefined;
  closeLabel?: string | undefined;
  actions?: ReactNode;
  fullScreen?: boolean | undefined;
  children?: ReactNode;
  testID?: string | undefined;
}
export function Dialog(p: DialogProps) {
  return useEverOpened(p.open) ? <MountedDialog {...p} /> : null;
}

function MountedDialog(p: DialogProps) {
  const titleText = (
    <TamaguiDialog.Title
      flex={1}
      fontFamily="$body"
      {...textVariant("title")}
      color="$color"
    >
      {p.title}
    </TamaguiDialog.Title>
  );
  const body = (
    <>
      {p.hideTitle ? <VisuallyHidden>{titleText}</VisuallyHidden> : null}
      {p.hideTitle && !p.closeLabel ? null : (
        <Row justifyContent="flex-end">
          {p.hideTitle ? null : titleText}
          {p.closeLabel ? (
            <IconButton
              icon="X"
              accessibilityLabel={p.closeLabel}
              size="sm"
              onPress={() => p.onOpenChange(false)}
            />
          ) : null}
        </Row>
      )}
      {p.description === undefined ? null : (
        <TamaguiDialog.Description
          fontFamily="$body"
          {...textVariant("label")}
          fontWeight="$regular"
          color="$colorSubtle"
        >
          {p.description}
        </TamaguiDialog.Description>
      )}
      {p.fullScreen ? (
        <Stack flex={1} minHeight={0}>
          {p.children}
        </Stack>
      ) : (
        <ScrollList flexShrink={1}>
          <Stack gap="$sm">{p.children}</Stack>
        </ScrollList>
      )}
      {p.actions ? <Stack gap="$sm">{p.actions}</Stack> : null}
    </>
  );
  return (
    <Modal
      open={p.open}
      onOpenChange={p.onOpenChange}
      placement={p.fullScreen ? "fullScreen" : "center"}
      described={p.description !== undefined}
      testID={p.testID}
    >
      {p.fullScreen ? <SafeAreaEdges>{body}</SafeAreaEdges> : body}
    </Modal>
  );
}

export interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  hideTitle?: boolean | undefined;
  children: ReactNode;
}
export function Sheet(p: SheetProps) {
  return useEverOpened(p.open) ? <MountedSheet {...p} /> : null;
}

function MountedSheet(p: SheetProps) {
  const { wide } = useMedia();
  const titleText = (
    <TamaguiDialog.Title
      fontFamily="$body"
      {...textVariant("label")}
      color="$colorMuted"
      paddingVertical="$xs"
    >
      {p.title}
    </TamaguiDialog.Title>
  );
  return (
    <Modal
      open={p.open}
      onOpenChange={p.onOpenChange}
      placement={wide ? "center" : "bottom"}
      described={false}
    >
      {p.hideTitle ? <VisuallyHidden>{titleText}</VisuallyHidden> : titleText}
      <ScrollList flexShrink={1}>
        <Stack gap="$xs">{p.children}</Stack>
      </ScrollList>
    </Modal>
  );
}
