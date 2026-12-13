import * as h from "./helpers";
import { isNostrRelay } from "./helpers/stack";

h.test(
  "an unknown sender's message reaches a device that has no Nostr relay, and moves when the sender is added",
  async ({ bootAccount: boot }, info) => {
    const [id, stranger] = await Promise.all([h.mkId(), h.mkId()]);
    const text = "Hello from an unknown sender";
    const base = {
      identity: id,
      assets: false,
      serviceWorkers: "allow" as const,
      goto: "/#contacts",
      waitReady: false,
    };
    const nostrDev = await boot("nostr", { ...base, waitInbox: true });
    const evoluOnly = await boot("evolu-only", {
      ...base,
      setup: async (_p, ctx) => ctx.routeWebSocket(isNostrRelay, () => {}),
    });
    await h.be(() => h.isHydrated(evoluOnly.page), true);
    await h.sendDirectMessage(stranger.nsec, id.npub, text);
    await h.cnt(h.unknownContactRows(nostrDev.page), 1);
    await h.cnt(h.unknownContactRows(evoluOnly.page), 1, 30_000);
    await h.unknownContactRows(evoluOnly.page).click();
    await h.see(
      evoluOnly.page.getByTestId("chat-bubble").filter({ hasText: text }),
    );
    await h.unknownContactRows(nostrDev.page).click();
    await h.visible(nostrDev.page, "chat-unknown-add").click();
    await h.at(
      nostrDev.page,
      `chat/${await h.savedContactId(nostrDev.page, stranger.npub)}`,
    );
    await h.see(
      nostrDev.page.getByTestId("chat-bubble").filter({ hasText: text }),
    );
    await h.open(evoluOnly.page, "contacts");
    await h.cnt(h.unknownContactRows(evoluOnly.page), 0, 30_000);
    await h.cards(evoluOnly.page).first().click();
    await h.see(
      evoluOnly.page.getByTestId("chat-bubble").filter({ hasText: text }),
    );
    await h.snap(info, "moved chat", evoluOnly.page);
  },
);
