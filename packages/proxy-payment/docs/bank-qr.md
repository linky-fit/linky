# Bank QR

`parseBankPayment(text)` normalizes SPD (`SPD*`), EPC SEPA (`BCD`/`SCT`, EUR), PAY by square (`PaymentOrder`, base32hex 16..4096 chars), payme.sk (`?V=1` or `/2/{m,e,q,p}/PME`, default `EUR`, splits `/VS.../SS.../KS...` `PI`), and Pix (`000201` + `br.gov.bcb.pix`, CRC-16, currency `986`, country `BR`, `***` txid omitted) into `{ format, fields, payload }`. Errors throw stable codes (`spd-missing-account`, `bank-payment-invalid-*`, `bank-payment-unsupported`). Use `tryParseBankPayment`, `isBankPaymentPayload`, and `getBankPaymentOfferCurrency` (`CZK` | `EUR` | `BRL`).

`createBlankBankPayment(currency)` starts manual entry (Pix for `BRL`, SPD otherwise). `getBankPaymentEditableFieldKeys(format)` lists editable fields. `updateBankPaymentFields(payment, edits)` validates (`normalizeBankAccountInput` mod-97 IBAN / mod-11 CZ/SK domestic, `formatDomesticBankAccount` for display; amounts `^\d+(\.\d{1,2})?$`; Pix ASCII accent-folding, field length caps, 2-decimal amounts, fresh CRC-16; SPD drops `CRC32`; payme forbids `RF` + `X-*`), re-encodes, and re-parses.

PAY by square bounds live in `patches/bysquare@4.0.0.patch` (<= 4096 chars, positive declared length, exact decompressed match, bounded payment/account loops) because parsing runs on untrusted chat text and in the service worker.
