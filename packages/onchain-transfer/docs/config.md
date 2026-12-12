# Config

Operator publishes `OnchainConfig` (`v: 1`) as NIP-78 in `ONCHAIN_CONFIG_IDENTIFIER` (`onchainConfigDraft`); Linky filters by operator pubkey and decodes with `decodeOnchainConfig`. `isOfferedAmount` checks fixed send `amounts`, `1..maxReceiveAmount` for fixed receives, or `minReceiveAmount` for any-amount (`null`) receives; `isClientVersionSupported` enforces `minClientVersion` (`YY.M.MICRO`).

## Service fee & Deposit terms

`serviceFee(amount, bps)` rounds up; `amountWithServiceFee` adds it. `serviceFeeBasisPoints(config, direction)` falls back to `feeBasisPoints` (operators publish the higher fee there for older clients); `isCurrentServiceFee` accepts either. For any-amount receives, `amountFromSent` inverts `amountWithServiceFee` and `depositTerms` returns `null` below `minReceiveAmount` + fee or `{ amount, fee, sendAmount }` capped at `maxReceiveAmount` (`sendAmount - fee === amount`).
