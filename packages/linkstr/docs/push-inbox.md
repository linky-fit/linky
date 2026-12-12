# Push inbox

Identity-free kind-1059 watcher for push servers (`PushInbox` Effect service or `watchPushInbox(config, onWrap)` Promise entry).

- Splits `recipients` into REQs of 250 (`limit: 1`), resubscribes with make-before-break on recipient set changes, refreshes periodically, validates outer wrap signature + `["linky", "push"]` marker + single `p` recipient via `decodePushWrap`, and dedupes live wraps across relays.
- Reports `PushWrapFailure` (`malformed-event`, `wrong-kind`, `invalid-signature`, `missing-push-marker`, `unexpected-recipient-count`) and `PushRelayStatusEvent` (`eose` | `attempt-ended`).
