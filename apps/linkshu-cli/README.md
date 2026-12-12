# @linky-fit/linkshu-cli

Terminal Cashu wallet built on `@linky-fit/linkshu` with plain locked JSON stores (`src/stores.ts`).

```bash
bun run linkshu --help
bun run linkshu --data-dir /tmp/wallet topup 128
bun run linkshu --data-dir /tmp/wallet balance
```

Commands: `balance`, `topup [amount]`, `receive [token]`, `send <amount>`, `melt [invoice]`, `restore`.
Options: `--data-dir <path>` (or `$LINKSHU_DATA_DIR`, default `~/.linkshu`), `--mint <url>` (or `$LINKSHU_MINT_URL`, default `http://localhost:3338`), `--verbose`, `--help`.
Files in data dir: `seed.hex` (mode `0600`, overridden by 128-hex `$LINKSHU_SEED`), `proofs.json`, `operations.json`, `kv.json`.
