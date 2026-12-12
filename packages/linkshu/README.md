# @linky-fit/linkshu

Typed [Effect](https://effect.website) Cashu wallet library. Each operation is a service taking a draft and returning a receipt over token text (`cashuA…`/`cashuB…`) — raw cashu-ts types never cross the boundary.

```bash
bun add @linky-fit/linkshu effect
```

```ts
import { Effect } from "effect";
import { Receive, ReceiveDraft, runLinkshu } from "@linky-fit/linkshu";

const receipt = await runLinkshu(
  { bip39Seed, keyValueStore, proofStore, operationStore },
  Effect.flatMap(Receive, (r) => r.receive(new ReceiveDraft({ text }))),
);
```

Without custom stores, `runLinkshu` uses non-durable in-memory defaults. See [`docs/README.md`](./docs/README.md). Subpath exports: `@linky-fit/linkshu/lightning-address` (no cashu-ts/Effect) and `@linky-fit/linkshu/payment-request` (NUT-18/NUT-26/BIP-321/POST without cashu-ts).

License: 0BSD (`LICENSE`).
