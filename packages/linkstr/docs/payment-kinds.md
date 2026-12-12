# Payment kinds

## Payment notices

`PaymentNotices.send(PaymentNoticeDraft)` sends a single-copy push-marked kind 24133 wrap (`WrapNotDelivered` on failure; no self echo). Inbound fact: `PaymentNoticeReceived`.
Wire: `["p", to]`, `["p", author]`, `["client", clientId]`, `["linky", "payment_notice"]`, optional `["context", "bank_payment_offer"]`, `["offer", offerId]`, content `"payment_notice"`.

## Bank offers

`BankOffers.send(BankOfferDraft)` sends a two-copy kind 24135 snapshot (`recipientFirst`, except `bank_details_sent` which is `selfFirst`; push-marked per `shouldPushBankOfferStatus`). Inbound facts: `BankOfferSnapshotReceived`, `OwnBankOfferSnapshotConfirmed`.
Wire: `["p", to]`, `["p", author]`, `["client", clientId]`, `["offer", offerId]`, `["offerer", offerer]`, `["linky", "bank_payment_offer"]`, `["status", status]`; content from `encodeBankOfferContent` (`type: "linky.bank_payment_offer"`, `version: 1`, fixed key order). Decoder enforces role rules between `offerer` and `rumor.pubkey`.
