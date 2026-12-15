import { Stack } from "@linky-fit/ui";
import { useState, type ComponentType, type ReactNode, type Ref } from "react";
import type { Screen } from "../copy";
import { ChatJumpScreen } from "./chatJump";
import { ChatPayFlowScreen } from "./chatPay";
import { ChatRequestFlowScreen } from "./chatRequest";
import { CashIntentScreen, ListingsScreen } from "./collaboration";
import { ContactBlockScreen } from "./contactBlock";
import { ContactsScreen, WalletScreen } from "./home";
import { LightningConfirmScreen } from "./lightningConfirm";
import { MessageActionsScreen } from "./messageActions";
import { MessageHoldScreen } from "./messageHold";
import { MintReview } from "./mintReview";
import { NfcProfileScreen } from "./nfcProfile";
import { OnchainSendScreen } from "./onchainSend";
import { PinConversation } from "./pinConversation";
import { ProfileOpenScreen, ProfileShareScreen } from "./profileShare";
import { ProxyOfferScreen } from "./proxy";
import { useInView } from "./playback";
import { RecurringListScreen } from "./recurring";
import { RestorePasteScreen } from "./restorePaste";
import { SlovakLanguageScreen } from "./slovakLanguage";
import { TokenShareScreen } from "./token";
import { TutorialReplayScreen } from "./tutorialReplay";

const demoScreens: Record<Screen, ComponentType> = {
  "cash-intent": CashIntentScreen,
  "chat-jump": ChatJumpScreen,
  "chat-payment": ChatPayFlowScreen,
  "chat-request": ChatRequestFlowScreen,
  "contact-block": ContactBlockScreen,
  contacts: ContactsScreen,
  "lightning-confirm": LightningConfirmScreen,
  listings: ListingsScreen,
  "message-actions": MessageActionsScreen,
  "message-hold": MessageHoldScreen,
  "mint-review": MintReview,
  "nfc-profile": NfcProfileScreen,
  "onchain-send": OnchainSendScreen,
  wallet: WalletScreen,
  "pin-conversation": PinConversation,
  "profile-open": ProfileOpenScreen,
  "profile-share": ProfileShareScreen,
  "proxy-offer": ProxyOfferScreen,
  "recurring-list": RecurringListScreen,
  "restore-paste": RestorePasteScreen,
  "slovak-language": SlovakLanguageScreen,
  "token-share": TokenShareScreen,
  "tutorial-replay": TutorialReplayScreen,
};

/** The app's surface under the phone's status bar. */
export function DemoSurface({
  ref,
  children,
}: {
  ref?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div ref={ref} className="demo-screen">
      <Stack
        flex={1}
        gap="$none"
        paddingTop="$huge"
        backgroundColor="$background"
      >
        {children}
      </Stack>
    </div>
  );
}

/** A demo screen that replays its animations whenever it comes into view while `active`. */
export function DemoScreen({
  screen,
  active = true,
}: {
  screen: Screen;
  active?: boolean;
}) {
  const { ref, inView } = useInView();
  const playing = active && inView;
  const [run, setRun] = useState({ playing, count: 0 });
  if (run.playing !== playing) {
    setRun({ playing, count: run.count + (playing ? 1 : 0) });
  }
  const Demo = demoScreens[screen];
  return (
    <DemoSurface ref={ref}>
      <Demo key={run.count} />
    </DemoSurface>
  );
}
