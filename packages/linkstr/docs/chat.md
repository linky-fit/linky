# Chat

`Chat` sends private messages (`sendText`, `sendImage`, `sendToken`, `edit`, `deleteMessage`), usually via `Outbox` (`chat.text`, `chat.image`, `chat.token`, `chat.edit`, `chat.delete`). Inbound facts on `WrapInbox`: `ChatMessageReceived`, `OwnChatMessageConfirmed` (`body`: `TextBody | ImageBody | TokenBody`), `ChatMessageDeleted`, `OwnChatMessageDeletionConfirmed`. Helpers: `parseCashuToken`, `extractWholeCashuToken`.

## Wire format

- Kind 14 (`sendText`, `sendToken`, `edit`): `["p", to]`, `["p", author]`, `["client", clientId]`, optional NIP-10 `["e", root, "", "root"]` / `["e", replyTo, "", "reply"]`, or `["edited_from", editOf]`. `sendText` push-marks recipient copy; `sendToken` uses `recipientFirst` order and optional `recipientRelays` (also accepts `PaymentRequestPayloadText`).
- Kind 15 (`sendImage`): content is `image.url`; tags add `file-type`, `encryption-algorithm` (`aes-gcm`), `decryption-key`, `decryption-nonce`, `x`, `ox`, `size`, optional `dim`, `name`, `encoding` (`base64`); push-marked.
- Kind 5 (`deleteMessage`): `["p", to]`, `["p", author]`, `["e", deleteOf]`, `["k", "14" | "15"]`, `["client", clientId]`, empty content.
