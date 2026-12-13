import * as Lsh from "@linky-fit/linkshu";
import type { ContactId } from "@linky-fit/linksync";
import { AsyncResult, Atom } from "effect/reactivity";
import * as LM from "../lib/misc";
import type { CashuPaymentRequestMessageInfo } from "../lib/wallet";
import * as C from "../utils";
import * as S from "./session";
import type {
  PaymentRequestQuote,
  QuoteLightningInvoiceOutcome,
} from "./wallet";

export { armAtoms, type OwnerCommands, ownerCommandsAtom } from "./session";
const K = S.keep;
export interface LightningInvoiceQuoteState {
  readonly invoice: string;
  readonly outcome: "pending" | QuoteLightningInvoiceOutcome;
}
export interface PendingCashuPaymentRequest {
  readonly request: CashuPaymentRequestMessageInfo;
  readonly quote: PaymentRequestQuote | null;
  readonly chat: {
    readonly message: C.LocalNostrMessage;
    readonly contact: C.ContactRowLike;
  } | null;
  readonly recipientDiffers: boolean;
  readonly insufficientAmount: number | null;
  readonly recipientName?: string | undefined;
  readonly summary?: string | undefined;
  readonly onPaid?: (() => void) | undefined;
  readonly isPaymentAuthorized?: (() => boolean) | undefined;
}
export const pendingLightningInvoiceAtom =
  K<Lsh.LightningInvoicePreview | null>(null);
export const lightningInvoiceQuoteAtom = K<LightningInvoiceQuoteState | null>(
  null,
);
export const pendingCashuPaymentRequestAtom =
  K<PendingCashuPaymentRequest | null>(null);
export const postPaySaveContactAtom = K<{
  readonly amountSat: number;
  readonly lnAddress: string;
} | null>(null);
export const pendingLnurlWithdrawAtom = K<Lsh.LnurlWithdrawPreview | null>(
  null,
);
export const lnurlWithdrawBusyAtom = K(false);
export const pendingLnurlAuthAtom = K<Lsh.LnurlAuthPreview | null>(null);
export const lnurlAuthBusyAtom = K(false);
export const lnurlAuthDoneAtom = K(false);
export const pendingSiteLoginAtom = K<LM.PendingSiteLogin | null>(null);
export const siteLoginBusyAtom = K(false);
export const siteLoginDoneAtom = K(false);
export const loginCommandsAtom = S.ownerCommandsAtom<{
  readonly closeLnurlAuthConfirmation: () => void;
  readonly confirmLnurlAuth: () => Promise<void>;
  readonly closeSiteLoginConfirmation: () => void;
  readonly confirmSiteLogin: () => Promise<void>;
}>();
export const seenReceiptsEnabledAtSecAtom = S.kvSeededAtom(
  C.getInitialSeenReceiptsEnabledAtSec,
  // "0" (not key removal) persists off; an absent key re-enables on next launch.
  (kv, sec) =>
    kv.setItem(
      C.SEEN_RECEIPTS_ENABLED_AT_SEC_STORAGE_KEY,
      sec === null ? "0" : String(sec),
    ),
  { persistSeed: true },
);
export const showProfileQrOnTiltAtom = S.kvSeededAtom(
  (kv, { device }) =>
    !device.requiresMotionPermission() &&
    C.getInitialShowProfileQrOnTiltEnabled(kv),
  (kv, on) => kv.setItem(C.SHOW_PROFILE_QR_ON_TILT_STORAGE_KEY, on ? "1" : "0"),
  { persistSeed: true },
);
export const motionPermissionPendingAtom = K(false);
export const displayPrefsAtom = S.kvSeededAtom(
  (kv, { device }) => {
    const pref = device.preferredLanguage();
    return {
      lang: C.readStoredLang(kv, pref),
      displayCurrency: C.getInitialDisplayCurrency(kv, pref),
      decimalAmountInputEnabled: C.getInitialDecimalAmountInputEnabled(kv),
    };
  },
  (kv, p) => {
    C.storeLang(kv, p.lang);
    kv.setItem(C.DISPLAY_CURRENCY_STORAGE_KEY, p.displayCurrency);
    kv.setItem(
      C.UNIT_TOGGLE_STORAGE_KEY,
      p.displayCurrency === "btc" ? "1" : "0",
    );
    kv.setItem(
      C.DECIMAL_AMOUNT_INPUT_STORAGE_KEY,
      p.decimalAmountInputEnabled ? "1" : "0",
    );
  },
  { persistSeed: true },
);
const deviceCurrAtom = S.keepRead((get) => {
  const { kv, device } = get(S.platformAtom);
  return C.getInitialAllowedDisplayCurrencies(kv, device.preferredLanguage());
});
const currSettingAtom = S.liveSettingAtom("displayCurrencies");
export const allowedDisplayCurrenciesAtom = Atom.readable((get) =>
  LM.resolveDisplayCurrencies(
    S.asyncVal(get(currSettingAtom)),
    get(deviceCurrAtom),
  ),
);
export const loadedDisplayCurrenciesAtom = Atom.readable((get) =>
  AsyncResult.isInitial(get(currSettingAtom))
    ? undefined
    : get(allowedDisplayCurrenciesAtom),
);
export const fiatRatesAtom = S.kvSeededAtom((kv): C.FiatRates | null =>
  Lsh.decodeFiatRates(kv.getItem(C.FIAT_RATES_CACHE_STORAGE_KEY)),
);
export interface ContactsGuideState {
  readonly doneAtStart: boolean;
  readonly step: number;
  readonly task: C.ContactsGuideKey;
}
export const contactsGuideAtom = K<ContactsGuideState | null>(null);
export const contactsGuideTargetContactIdAtom = K<ContactId | null>(null);
export const contactsGuideHighlightRectAtom = K<{
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
} | null>(null);
export const contactsOnboardingDismissedAtom = S.kvFlagAtom(
  C.CONTACTS_ONBOARDING_DISMISSED_STORAGE_KEY,
);
export const contactsOnboardingCelebratingAtom = K(false);
export interface NavIntents {
  readonly cashuTokensBackTo: "advanced" | null;
  readonly contactPayBackToChat: ContactId | null;
  readonly evoluDataBackTo: "advanced" | null;
  readonly openSavedContactNpub: string | null;
  readonly openFeedbackChat: boolean;
}
export const navIntentsAtom = K<NavIntents>({
  cashuTokensBackTo: null,
  contactPayBackToChat: null,
  evoluDataBackTo: null,
  openFeedbackChat: false,
  openSavedContactNpub: null,
});
export const profileShareOverlayOpenAtom = K(false);
export interface PaidOverlay {
  readonly id: number;
  readonly details: LM.PaidOverlayDetails | null;
  readonly phase: LM.PaidOverlayPhase;
  readonly title: string | null;
}
export const paidOverlayAtom = K<PaidOverlay | null>(null);
export const paidOverlayCommandsAtom = S.keepRead((get) => {
  const reg = get.registry;
  let nextId = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = () => (timer !== null && clearTimeout(timer), (timer = null));
  get.addFinalizer(clear);
  return {
    showPaymentSending: (details: LM.PaidOverlayDetails) => (
      clear(),
      reg.set(paidOverlayAtom, {
        id: ++nextId,
        details,
        phase: "sending",
        title: null,
      })
    ),
    dismissPaymentSending: () =>
      reg.update(paidOverlayAtom, (c) => (c?.phase === "sending" ? null : c)),
    dismissPaid: () => {
      if (reg.get(paidOverlayAtom)?.phase !== "done") return;
      clear();
      reg.set(paidOverlayAtom, null);
    },
    showPaid: (title: string, details: LM.PaidOverlayDetails | null) => {
      clear();
      const cur = reg.get(paidOverlayAtom);
      const id = cur?.phase === "sending" ? cur.id : ++nextId;
      reg.set(paidOverlayAtom, { id, details, phase: "done", title });
      timer = setTimeout(
        () => (reg.set(paidOverlayAtom, null), (timer = null)),
        2000,
      );
    },
  };
});
export type ScanEntryPoint = "contacts" | "receive" | "send";
export const SCAN_DIAGNOSTICS_START: {
  reads: number;
  lastRejection: string;
  lastValue: string;
  animation: { received: number; expected: number | null } | null;
} = { animation: null, lastRejection: "", lastValue: "", reads: 0 };
export const scanIsOpenAtom = K(false);
export const scanEntryPointAtom = K<ScanEntryPoint | null>(null);
export const scanDiagnosticsAtom = K(SCAN_DIAGNOSTICS_START);
export const scanCommandsAtom = S.ownerCommandsAtom<{
  readonly openScan: () => void;
  readonly openReceiveScan: () => void;
  readonly openWalletScan: () => void;
  readonly closeScan: () => void;
  readonly cycleScanCamera: () => void;
  readonly onPickScanImage: () => void;
  readonly pasteScanValue: (entryPoint?: ScanEntryPoint) => Promise<void>;
  readonly handleScannedText: (text: string) => Promise<void>;
}>();
export const statusAtom = K<string | null>(null);
export interface PushToastOptions {
  onClick?: () => void;
  actions?: ReadonlyArray<{ label: string; onClick: () => void }>;
}
interface Toast extends PushToastOptions {
  id: string;
  message: string;
}
export type PushToast = (message: string, options?: PushToastOptions) => void;
export const toastsAtom = K<ReadonlyArray<Toast>>([]);
export const toastCommandsAtom = S.keepRead((get) => {
  const reg = get.registry;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const clr = (id: string) => (clearTimeout(timers.get(id)), timers.delete(id));
  const rm = (id: string) =>
    reg.update(toastsAtom, (xs) => xs.filter((t) => t.id !== id));
  get.addFinalizer(() => (timers.forEach(clearTimeout), timers.clear()));
  return {
    dismissToast: (id: string) => (rm(id), clr(id)),
    pushToast: (message: string, opts?: PushToastOptions) => {
      const text = message.trim();
      if (!text) return;
      const id = `${Date.now()}_${Math.random().toString(16).slice(2)}`;
      const next = [...reg.get(toastsAtom), { id, message: text, ...opts }];
      next.slice(0, -2).forEach((d) => clr(d.id));
      reg.set(toastsAtom, next.slice(-2));
      timers.set(
        id,
        setTimeout(
          () => (rm(id), timers.delete(id)),
          opts?.actions ? 6000 : 2500,
        ),
      );
    },
  };
});
