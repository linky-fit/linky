# App messages

`AppMessages.send(AppMessageDraft)` (or `Outbox` operation `appMessage`) sends a recipient-only private message (`WrapNotDelivered` on failure; content is redacted in inspector logs). Build typed codecs with `appMessageChannel(app, schema)` -> `{ app, draft(to, msg, opts?), decode(event) }`. Inbound fact: `AppMessageReceived`.

## Wire format

Kind 24137: `["p", to]`, `["p", author]`, `["client", clientId]`, `["linky", "app_message"]`, `["app", namespace]`, content = opaque string (JSON for `appMessageChannel`).
