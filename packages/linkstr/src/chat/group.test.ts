import { Effect, Result } from "effect";
import { finalizeEvent } from "nostr-tools";
import { ClientId, RelayUrl, RumorId, UnixSeconds } from "../domain/primitives";
import { runLinkstr } from "../headless";
import { decodeWrapForIdentity } from "../inbox/decodeWrapEvent";
import { unwrapToRumor } from "../internal/giftWrap";
import { makeIdentity, recipientOf, stubWrapTransport } from "../testing";
import type { SignedWrapEvent } from "../testing";
import { Emoji } from "../reactions/domain";
import { Chat } from "./Chat";
import { GroupActionDraft, GroupMessageDraft, MessageText } from "./domain";

const alice = makeIdentity();
const bob = makeIdentity();
const carol = makeIdentity();
const members = [alice, bob, carol];
const read = RelayUrl.make("wss://read.test");
const draft = new GroupMessageDraft({
  recipients: [bob.pubkey, carol.pubkey],
  content: MessageText.make("Saturday?"),
  subject: "Trip",
  sentAt: UnixSeconds.make(1_754_000_000),
  clientId: ClientId.make("trip-1"),
});

const dmRelay = (
  member: typeof alice,
  url = `wss://${member.pubkey}.test`,
  time = 10,
) =>
  finalizeEvent(
    {
      kind: 10050,
      content: "",
      created_at: time,
      tags: [["relay", url]],
    },
    member.secretKey,
  );
const lists = members.map((member) => dmRelay(member));

const send = async (
  message: GroupActionDraft | GroupMessageDraft = draft,
  stored = lists,
) => {
  const wraps: SignedWrapEvent[] = [];
  const lookups: string[][] = [];
  const transport = stubWrapTransport(
    wraps,
    (wrap, relay) => {
      expect(relay).toBe(`wss://${recipientOf(wrap)}.test`);
      return recipientOf(wrap) !== carol.pubkey;
    },
    {
      fetch: (_, filter) => {
        expect(filter.kinds).toContain(10050);
        lookups.push(filter.authors ?? []);
        return Effect.succeed(stored);
      },
    },
  );
  const result = await runLinkstr(
    {
      secretKey: alice.secretKey,
      readRelays: [read],
      writeRelays: [read],
      transport,
    },
    Effect.flatMap(Chat, (chat) => chat.sendGroupMessage(message)),
  );
  return { wraps, result, lookups };
};

describe("NIP-17 groups", () => {
  it("wraps one rumor independently for each member's own DM relays and retries failed copies by the same id", async () => {
    const { wraps, result, lookups } = await send();
    expect(lookups).toHaveLength(3);
    expect(lookups.every((authors) => authors.length === 1)).toBe(true);
    expect(result.failed).toEqual([carol.pubkey]);
    expect(result.missingRelays).toEqual([]);
    expect(result.copies).toMatchObject([
      {
        recipient: bob.pubkey,
        delivery: { acceptedBy: [`wss://${bob.pubkey}.test`] },
      },
      {
        recipient: carol.pubkey,
        delivery: {
          acceptedBy: [],
          rejectedBy: [{ relay: `wss://${carol.pubkey}.test` }],
        },
      },
      {
        recipient: alice.pubkey,
        delivery: { acceptedBy: [`wss://${alice.pubkey}.test`] },
      },
    ]);
    expect(new Set(wraps.map((wrap) => wrap.pubkey)).size).toBe(3);
    for (const member of members) {
      const wrap = wraps.find((copy) => recipientOf(copy) === member.pubkey);
      assert(wrap);
      expect(wrap.tags).toEqual([["p", member.pubkey]]);
      const rumor = Result.getOrThrow(unwrapToRumor(wrap, member.secretKey));
      expect(rumor.kind).toBe(14);
      expect(rumor.tags.filter(([key]) => key === "p")).toEqual(
        [...draft.recipients].sort().map((recipient) => ["p", recipient]),
      );
      expect(decodeWrapForIdentity(wrap, member.secretKey)).toMatchObject({
        _tag: "GroupMessageReceived",
        messageId: result.rumorId,
        from: alice.pubkey,
        members: members.map((m) => m.pubkey).sort(),
        text: draft.content,
        subject: draft.subject,
        sentAt: draft.sentAt,
      });
    }
    const retry = await send(
      new GroupMessageDraft({
        ...draft,
        recipients: [...draft.recipients].reverse(),
        retryOnly: [...result.failed, makeIdentity().pubkey],
      }),
    );
    expect(retry.result.copies.map((copy) => copy.recipient)).toEqual([
      carol.pubkey,
    ]);
    expect(retry.result.rumorId).toBe(result.rumorId);
    expect(retry.lookups).toEqual([[carol.pubkey]]);
    expect(retry.wraps.map(recipientOf)).toEqual([carol.pubkey]);
  });

  it("delivers reply references and actions to every member, including the author", async () => {
    const target = RumorId.make("ab".repeat(32));
    const root = RumorId.make("cd".repeat(32));
    const reply = new GroupMessageDraft({ ...draft, replyTo: target, root });
    const actions = [
      { kind: "edit", target, text: MessageText.make("Sunday?") },
      { kind: "reaction", target, emoji: Emoji.make("🔥") },
      { kind: "retract", target },
      { kind: "delete", target },
    ] as const;
    for (const message of [
      reply,
      ...actions.map(
        (action) =>
          new GroupActionDraft({
            recipients: draft.recipients,
            sentAt: draft.sentAt,
            clientId: draft.clientId,
            action,
          }),
      ),
    ]) {
      const { wraps, result } = await send(message);
      for (const member of members) {
        const wrap = wraps.find((copy) => recipientOf(copy) === member.pubkey);
        assert(wrap);
        expect(decodeWrapForIdentity(wrap, member.secretKey)).toMatchObject({
          _tag: "GroupMessageReceived",
          from: alice.pubkey,
          messageId: result.rumorId,
          members: members.map((m) => m.pubkey).sort(),
          ...("action" in message
            ? { action: message.action }
            : { replyTo: target, root, text: draft.content }),
        });
      }
    }
  });

  it("publishes nothing when the newest signed relay list has no usable DM relay", async () => {
    const { result, wraps } = await send(draft, [
      ...lists,
      dmRelay(bob, "ws://localhost:9000", 11),
      { ...dmRelay(bob, "wss://forged.test", 12), content: "tampered" },
    ]);
    expect(wraps).toEqual([]);
    expect(result.copies).toEqual([]);
    expect(result.missingRelays).toEqual([bob.pubkey]);
    expect([...result.failed].sort()).toEqual(
      members.map((member) => member.pubkey).sort(),
    );
  });

  it("uses the lower event id for NIP-01 relay list ties", async () => {
    const [lower, higher] = [
      dmRelay(bob, "ws://localhost:9000", 11),
      dmRelay(bob, undefined, 11),
    ].sort((a, b) => a.id.localeCompare(b.id));
    assert(lower && higher);
    const { result } = await send(draft, [...lists, higher, lower]);
    expect(result.missingRelays).toEqual(
      lower.tags[0]?.[1]?.startsWith("ws:") ? [bob.pubkey] : [],
    );
  });

  it("cannot turn a group send into a direct message", async () => {
    expect(
      () =>
        new GroupMessageDraft({
          ...draft,
          recipients: [bob.pubkey, bob.pubkey],
        }),
    ).toThrow();
    await expect(
      send(
        new GroupMessageDraft({
          ...draft,
          recipients: [bob.pubkey, alice.pubkey],
        }),
      ),
    ).rejects.toMatchObject({ _tag: "InvalidGroupRecipients" });
  });
});
