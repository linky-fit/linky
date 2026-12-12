# @linky-fit/proxy-payment

Pure proxy bank-payment domain: bank QR parsing/editing and offer state, selectors, drafts, stagger queue, and advertised currencies. Kind 24135 transport lives in `@linky-fit/linkstr` ([bank offers](../linkstr/docs/payment-kinds.md#bank-offers)).

- No React, Evolu, storage, i18n, or clock reads (`nowSec` is always passed in); keyed by peer pubkey + offer id.
- Guides: [Offers](./docs/offers.md) · [Bank QR](./docs/bank-qr.md)
