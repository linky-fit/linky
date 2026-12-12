# On-chain operator

Console for fulfilling Linky on-chain transfers (see `GLOSSARY.md` and [`packages/onchain-transfer/docs`](../../packages/onchain-transfer/docs/README.md)), deployed to https://operator.twoballers.dev. Signs in with the recovery seed of the operator's Linky account (`VITE_ONCHAIN_OPERATOR_NPUB`).

- **Transfers**: auto-accepts sends (holding early/partial Cashu in `onchain-operator.earlyEcash`) and valid receives (assigning unused or reserved BIP86 deposit addresses, polling Esplora every 20s and on focus); supports any-amount receives, txid-verified payouts/refunds, manual bookkeeping (close/reopen/test).
- **Chats**: NIP-17 user chats with inline transfer cards, wait-state pills, reserved deposit address notices, and raw message log.
- **Wallet**: combined Cashu + watch-only Taproot on-chain balance (sats/CZK), Cashu sends (npub / Linky NIP-05 / BOLT11 / LNURL), and sent-token take-back.
- **Stats & Settings**: period/monthly analytics, BIP86 xpub/descriptor, directional fees, limits, pause, min Linky version, watcher alerts, and Blossom profile picture upload.

## Local dev & deploy

```bash
docker compose -f docker-compose.dev.yml up -d --wait
bun run bitcoin:up && bun run bitcoin -- init
bun run onchain-operator:dev        # http://localhost:5295 (or :dev:prod for mainnet)
bun run onchain-operator:build      # static build for Vercel project linky-swap-operator
```

## Dev fixture (regtest only — never fund on mainnet)

- Seed: `hand pregnant academic academic curious twin literary criminal teaspoon academic lying empty pipeline infant axle failure repair exotic frequent march`
- Npub: `npub1j3ntgmxzkw4rrxeh5ksrkca4tq994exjxxz2xr8dwp6xzgtjqq3s490wfg`
- BIP86 `m/86'/1'/0'` tpub: `tpubDDfvzhdVV4unsoKt5aE6dcsNsfeWbTgmLZPi8LQDYU2xixrYemMfWJ3BaVneH3u7DBQePdTwhpybaKRU95pi6PMUtLPBJLVQRpzEnjfjZzX`
- tprv: `tprv8gytrHbFLhE7zLJ6BvZWEDDGJe8aS8VrmFnvqpMv8CEZtUbn2NY5KoRKQNpkcL1yniyCBRi7dAPy4kUxHkcSvd9jzLmLMEG96TPwant2jbX` (addr #0: `bcrt1p8wpt9v4frpf3tkn0srd97pksgsxc5hs52lafxwru9kgeephvs7rqjeprhg`)
- Import into regtest: `bun run bitcoin -- import-descriptor operator 'tr(<tprv>/0/*)'`
