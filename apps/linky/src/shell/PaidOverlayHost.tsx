import { useAtomValue } from "@linky-fit/linkstr-react";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { profileCacheAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import {
  displayPrefsAtom,
  fiatRatesAtom,
} from "@linky-fit/linky-core/state/shell/displayPrefs";
import {
  paidOverlayAtom,
  paidOverlayCommandsAtom,
  type PaidOverlay,
} from "@linky-fit/linky-core/state/shell/paidOverlay";
import { formatDisplayAmountParts } from "@linky-fit/linky-core/utils/displayAmounts";
import { PaymentBanner } from "@linky-fit/ui";

/** A payment's progress and the confirmation it ends on, as a banner that leaves the screen usable. */
export function PaidOverlayHost() {
  const overlay = useAtomValue(paidOverlayAtom);
  return overlay ? <PaidBanner key={overlay.id} overlay={overlay} /> : null;
}

function PaidBanner({ overlay }: { readonly overlay: PaidOverlay }) {
  const { t } = useTranslation();
  const { dismissPaid } = useAtomValue(paidOverlayCommandsAtom);
  const { displayCurrency, lang } = useAtomValue(displayPrefsAtom);
  const fiatRates = useAtomValue(fiatRatesAtom);
  const pictureByNpub = useAtomValue(profileCacheAtom).pictureByNpub;
  const contacts = useAtomValue(contactsAtom);
  const { details, phase, title } = overlay;
  const contact = details?.contact ?? null;
  const npub = contact?.npub ?? null;
  // The saved contact's name follows its profile, which can arrive after the payment started.
  const name =
    (npub ? contacts.find((saved) => saved.npub === npub)?.name : null) ??
    contact?.name;
  const direction = details?.direction ?? null;
  const amount =
    details?.amountSat != null && details.amountSat > 0
      ? formatDisplayAmountParts(details.amountSat, {
          displayCurrency,
          fiatRates,
          lang,
        })
      : null;
  const headline =
    phase === "sending"
      ? t("paidHeadlineSending")
      : direction === null
        ? (title ?? t("paid"))
        : direction === "out"
          ? t("paidHeadlineSent")
          : t("paidHeadlineReceived");
  return (
    <PaymentBanner
      title={headline}
      amount={amount ? `${amount.approxPrefix}${amount.amountText}` : undefined}
      unit={amount?.unitLabel}
      avatar={
        contact
          ? {
              name: name ?? "",
              uri: contactPictureUrl(npub, pictureByNpub) ?? undefined,
            }
          : undefined
      }
      direction={direction ?? undefined}
      pending={phase === "sending"}
      onDismiss={dismissPaid}
    />
  );
}
