# Getting started

Supply a `NostrSecretKey` (`identityFromNsec` / `decodeNsec`) and validated `RelayUrl` arrays (`DEFAULT_NOSTR_RELAYS.filter(Schema.is(RelayUrl))`).

## Two ways to run

- **One-shot / headless (`runLinkstr`):** builds fresh services + pool, runs one Effect, tears down the pool.
  ```ts
  import {
    Chat,
    MessageText,
    RelayUrl,
    runLinkstr,
    TextMessageDraft,
  } from "@linky-fit/linkstr";
  import { Effect } from "effect";
  const receipt = await runLinkstr(
    {
      secretKey,
      readRelays: [RelayUrl.make("wss://relay.damus.io")],
      writeRelays: [RelayUrl.make("wss://relay.damus.io")],
    },
    Effect.flatMap(Chat, (chat) =>
      chat.sendText(
        new TextMessageDraft({ to: peer, content: MessageText.make("hi") }),
      ),
    ),
  );
  ```
- **Long-lived (`linkstrServices`):** builds the shared Effect layer over `transport`, optional `outboxStore`, `inboxCursorStore`, and `handledWrapStore`. In React apps, use `@linky-fit/linkstr-react` ([react.md](./react.md)).
