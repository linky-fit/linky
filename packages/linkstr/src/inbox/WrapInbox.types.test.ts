import type { Effect } from "effect";
import type { LinkstrIdentity } from "../services/LinkstrIdentity";
import type { NostrTransport } from "../services/NostrTransport";
import type { RelayPolicy } from "../services/RelayPolicy";
import type { InboxCursorStore } from "./InboxCursorStore";
import type { WrapInbox } from "./WrapInbox";

describe("WrapInbox.make", () => {
  it("needs only the services it needed when it was published", () => {
    expectTypeOf<Effect.Services<typeof WrapInbox.make>>().toEqualTypeOf<
      LinkstrIdentity | NostrTransport | RelayPolicy | InboxCursorStore
    >();
  });
});
