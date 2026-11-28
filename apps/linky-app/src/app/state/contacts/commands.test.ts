// @vitest-environment jsdom
import {
  createId,
  directConversationIdFor,
  ShardDbError,
} from "@linky-fit/linksync";
import { encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { Effect } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vitest";
import {
  makeTestAppRegistry,
  openTestEvolu,
} from "../../../testUtils/appRegistry";
import { signedInSession } from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { UNKNOWN_CONTACT_ID_PREFIX } from "@linky-fit/linky-core/utils/constants";
import { toUnknownSenderWriteRow } from "@linky-fit/linky-core/lib/messageRows";
import {
  contactsRepositoryAtom,
  conversationsRepositoryAtom,
  unknownSendersRepositoryAtom,
} from "@linky-fit/linky-core/state/session/store";
import {
  contactsCommandsAtom,
  saveNpubContactAtom,
} from "@linky-fit/linky-core/state/contacts/commands";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";

const openLinkyStore = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linksync/evolu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linksync/evolu")>()),
  openLinkyEvolu: () => Promise.resolve({}),
  openLinkyStore,
}));
const reportAppLog = vi.hoisted(() => vi.fn());
vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({ reportAppLog }));

const result = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Parameters<typeof AtomRegistry.getResult<A, E>>[1],
) => Effect.runPromise(AtomRegistry.getResult(registry, atom));

const boot = async () => {
  openLinkyStore.mockResolvedValue(makeTestLinkyStore().store);
  const registry = makeTestAppRegistry({ session: signedInSession() });
  await openTestEvolu(registry);
  return {
    registry,
    commands: await result(registry, contactsCommandsAtom),
    contacts: await result(registry, contactsRepositoryAtom),
    conversations: await result(registry, conversationsRepositoryAtom),
    unknownSenders: await result(registry, unknownSendersRepositoryAtom),
  };
};

describe("contacts commands", () => {
  it("deletes a contact with its chat read, then restores it with what its npub sent meanwhile", async () => {
    const { commands, contacts, conversations, unknownSenders } = await boot();
    const peer = makeIdentity();
    const id = createId<"Contact">();
    await Effect.runPromise(
      contacts.insert({
        id,
        name: "Bob",
        npub: encodeNpub(peer.pubkey),
      }),
    );

    expect(await commands.deleteContact(id)).toEqual({ ok: true });
    const deleted = await Effect.runPromise(contacts.byId(id));
    expect(deleted?.archivedAtSec).toBeGreaterThan(0);
    expect(reportAppLog).toHaveBeenCalledWith(
      expect.objectContaining({ tag: "contacts.deleted" }),
    );

    const unknownContactId = `${UNKNOWN_CONTACT_ID_PREFIX}${peer.pubkey}`;
    const row = toUnknownSenderWriteRow(
      createId<"Message">(),
      peer.pubkey,
      {
        contactId: unknownContactId,
        content: "still there?",
        createdAtSec: 100,
        direction: "in",
        pubkey: peer.pubkey,
        rumorId: null,
        wrapId: "wrap-1",
      },
      "wrap-1",
    );
    if (!row) throw new Error("unstorable message");
    await Effect.runPromise(unknownSenders.insert(row));

    expect(await commands.restoreContact(id)).toEqual({ ok: true });
    expect((await Effect.runPromise(contacts.byId(id)))?.archivedAtSec).toBe(
      null,
    );
    await vi.waitFor(async () =>
      expect(
        (await Effect.runPromise(conversations.messages.all)).map(
          (message) => message.conversationId,
        ),
      ).toEqual([directConversationIdFor(id)]),
    );
  });

  it("reports a restore that succeeded when reading the contact back fails", async () => {
    const { commands, contacts } = await boot();
    const id = createId<"Contact">();
    await Effect.runPromise(contacts.insert({ id, name: "Bob" }));
    expect(await commands.deleteContact(id)).toEqual({ ok: true });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(contacts, "byId").mockReturnValueOnce(
      Effect.die(new Error("database closed")),
    );

    expect(await commands.restoreContact(id)).toEqual({ ok: true });
    vi.restoreAllMocks();
    expect((await Effect.runPromise(contacts.byId(id)))?.archivedAtSec).toBe(
      null,
    );
  });
});

describe("saveNpubContactAtom", () => {
  const npub = encodeNpub(makeIdentity().pubkey);

  it("answers with the new id at once and saves an npub once until its row is read back", async () => {
    const { contacts, registry } = await boot();
    const save = await result(registry, saveNpubContactAtom);
    const failed = vi.fn();

    const first = save(npub, failed);
    const again = save(npub, failed);

    expect(first).toMatchObject({ created: true, contact: { npub } });
    expect(again).toMatchObject({
      created: false,
      contact: { id: first?.contact.id },
    });
    await vi.waitFor(async () =>
      expect(await Effect.runPromise(contacts.all)).toHaveLength(1),
    );
    const [row] = await Effect.runPromise(contacts.all);
    expect(row?.name).toMatch(/\S/);
    await vi.waitFor(() =>
      expect(registry.get(contactsAtom).map((contact) => contact.id)).toEqual([
        first?.contact.id,
      ]),
    );
    expect(save(npub, failed)).toMatchObject({
      created: false,
      contact: { id: first?.contact.id },
    });
    expect(failed).not.toHaveBeenCalled();
  });

  it("reports a failed insert and lets the npub be saved again", async () => {
    const { contacts, registry } = await boot();
    const save = await result(registry, saveNpubContactAtom);
    vi.spyOn(contacts, "insert").mockReturnValueOnce(
      Effect.fail(
        new ShardDbError({ table: "contact", message: "scope unavailable" }),
      ),
    );
    const failed = vi.fn();

    expect(save(npub, failed)?.created).toBe(true);
    await vi.waitFor(() =>
      expect(failed).toHaveBeenCalledWith(
        expect.stringContaining("scope unavailable"),
      ),
    );
    expect(save(npub, failed)?.created).toBe(true);
  });
});
