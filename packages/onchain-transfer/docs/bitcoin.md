# Bitcoin

`BitcoinNetwork` is `mainnet`, `testnet` (testnet3/4), `signet`, or `regtest`.

## Deposit addresses

`parseDepositXpub(text, network)` validates a bare key or Taproot descriptor matching `network` (`xpub` mainnet, `tpub` elsewhere) at account depth (`null` if invalid). `deriveDepositAddress` (`0/index`) and `deriveAccountAddress` (`chain: 0 | 1`) derive BIP86 Taproot addresses and throw on wrong-network keys. Reuse a user's latest closed unpaid receive address while Esplora shows no history; otherwise increment `addressIndex` skipping used addresses, and accept nothing while Esplora is unreachable. `canonicalBitcoinAddress` validates P2PKH/P2SH/P2WPKH/P2WSH/P2TR addresses and lowercases bech32; `isValidBitcoinAddress`, `sameBitcoinAddress`, `bitcoinPaymentUri`, `explorerTxUrl`, `explorerAddressUrl`, and `esploraApiUrl` handle validation and links. `makeEsploraClient({ baseUrl, fetch })` exposes `addressTransactions`, `addressStats`, `tipHeight`, and `transaction` failing with `EsploraError`; `paysAddress`, `depositStatus` (received at `REQUIRED_CONFIRMATIONS`), and `findPayout` inspect transactions.
