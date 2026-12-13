import type { Pubkey, WrapInboxEvent } from "@linky-fit/linkstr";
import type { OnchainTransferUpdate } from "@linky-fit/onchain-transfer";
import { bankPaymentOfferMessageText } from "@linky-fit/proxy-payment";
import { formatInteger } from "../utils/formatting";
import * as CN from "./cashuNotificationCopy";
import { operatorTransferUpdate } from "./onchainOperator";
import { extractCashuTokenFromText } from "./tokenText";
export interface PushedWrapCopy {
  readonly body: string;
  readonly isCashu: boolean;
  readonly isPaymentNotice: boolean;
  readonly senderPubkey: Pubkey | null;
}
// readyToSend|readyToReceive|completed|denied|refunded|updated
const ONCHAIN: Record<CN.LangKey, string> = {
  cs: "Připraveno: zaplaťte {total} a do vaší bitcoinové peněženky odešleme {amount}.|Připraveno: pošlete {total} ze své bitcoinové peněženky.|Vaše on-chain transakce je dokončená|Vaše on-chain transakce byla zamítnuta|Peníze z vaší on-chain transakce byly vráceny|Vaše on-chain transakce byla aktualizována",
  de: "Bereit: Zahle {total}, um {amount} an deine Bitcoin-Wallet zu senden.|Bereit: Sende {total} von deiner Bitcoin-Wallet.|Deine On-Chain-Transaktion ist abgeschlossen|Deine On-Chain-Transaktion wurde abgelehnt|Deine On-Chain-Transaktion wurde erstattet|Deine On-Chain-Transaktion wurde aktualisiert",
  pt: "Pronto: pague {total} para enviar {amount} para sua carteira bitcoin.|Pronto: envie {total} da sua carteira bitcoin.|Sua transação on-chain foi concluída|Sua transação on-chain foi recusada|Sua transação on-chain foi reembolsada|Sua transação on-chain foi atualizada",
  sk: "Pripravené: zaplaťte {total} a do vašej bitcoinovej peňaženky odošleme {amount}.|Pripravené: pošlite {total} zo svojej bitcoinovej peňaženky.|Vaša on-chain transakcia je dokončená|Vaša on-chain transakcia bola zamietnutá|Peniaze z vašej on-chain transakcie boli vrátené|Vaša on-chain transakcia bola aktualizovaná",
  en: "Ready: pay {total} to send {amount} to your bitcoin wallet.|Ready: send {total} from your bitcoin wallet.|Your on-chain transaction is complete|Your on-chain transaction was declined|Your on-chain transaction was refunded|Your on-chain transaction was updated",
};
const onchainCopy = (
  l: string | null | undefined,
  u: OnchainTransferUpdate,
): string => {
  const c = ONCHAIN[CN.langKey(l)].split("|");
  const s = (a: number) => `${formatInteger(a, l ?? undefined)} sat`;
  if (u.status === "accepted")
    return (u.depositAddress === undefined ? c[0]! : c[1]!)
      .replace("{total}", s(u.sendAmount))
      .replace("{amount}", s(u.sendAmount - u.fee));
  if (u.status === "completed")
    return u.depositAddress === undefined ? c[2]! : c[5]!;
  return u.status === "denied"
    ? c[3]!
    : u.status === "refunded"
      ? c[4]!
      : c[5]!;
};
export const truncateNotificationBody = (v: string): string => {
  const n = v.trim();
  return n.length <= 140 ? n : `${n.slice(0, 140)}…`;
};
export const pushedWrapCopy = (
  ev: WrapInboxEvent,
  opts: {
    readonly language: string | null | undefined;
    readonly operatorPubkey: Pubkey | null;
  },
): PushedWrapCopy | null => {
  const l = opts.language;
  const mk = (
    body: string,
    senderPubkey: Pubkey | null,
    isCashu = false,
    isPaymentNotice = false,
  ): PushedWrapCopy => ({ body, isCashu, isPaymentNotice, senderPubkey });
  if (ev._tag === "PaymentNoticeReceived")
    return mk(
      ev.context === "bank_payment_offer"
        ? CN.getBankPaymentReimbursementCopyForLanguage(l)
        : CN.getReceivedMoneyCopyForLanguage(l),
      ev.from,
      false,
      true,
    );
  if (ev._tag === "BankOfferSnapshotReceived")
    return mk(
      ev.text ?? bankPaymentOfferMessageText(ev.amountText, ev.status),
      ev.from,
    );
  if (ev._tag === "ChatMessageReceived") {
    const b = ev.body;
    if (
      b._tag === "TokenBody" ||
      (b._tag === "TextBody" && extractCashuTokenFromText(b.text) !== null)
    )
      return mk(CN.getReceivedMoneyCopyForLanguage(l), ev.from, true);
    if (b._tag === "ImageBody")
      return mk(
        CN.getChatAttachmentCopyForLanguage(
          l,
          b.image.fileType === "application/pdf" ? "pdf" : "image",
        ),
        ev.from,
      );
    if (b._tag === "TextBody")
      return mk(
        truncateNotificationBody(
          CN.getChatTextNotificationCopyForLanguage(l, b.text),
        ),
        ev.from,
      );
  }
  if (ev._tag === "AppMessageReceived") {
    const u = operatorTransferUpdate(ev, opts.operatorPubkey);
    return u ? mk(onchainCopy(l, u), null) : null;
  }
  return null;
};
