import * as E from "@evolu/common";
import { authTemplate, normalizeAudience } from "@linky-fit/linkauth";
import { isCanonicalAuthTemplate } from "@linky-fit/linkauth/signer";
import * as LSH from "@linky-fit/linkshu";
import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import * as L from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import * as LS from "@linky-fit/linksync";
import { isAwaitingFirstHydration } from "@linky-fit/linksync/evolu";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { mnemonicToSeedSync, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { Effect, Exit, Layer, Result, Schema } from "effect";
import { getPublicKey, nip19, verifyEvent } from "nostr-tools";
import { decrypt, getConversationKey } from "nostr-tools/nip44";
import { wrapEvent } from "nostr-tools/nip59";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  makeIdentitySecrets,
  SecretsNotSaved,
} from "../platform/identitySecrets";
import type { SecretRead } from "../platform/ports";
import type { SessionSecrets, SignedInSession } from "../platform/session";
import {
  memoryKv,
  signedInSession,
  testPlatformPorts,
} from "../testing/appRegistry";
import { buildCashuToken } from "../testing/cashuToken";
import { makeTestLinkyStore } from "../testing/linkyStore";
import { createSecretKey } from "../testing/nostrKeys";
import type * as T from "../types/appTypes";
import { UNKNOWN_CONTACT_ID_PREFIX as UNK } from "../utils/constants";
import { makeNostrRelays } from "../utils/nostrRelays";
import * as AS from "./accountSetup";
import * as BC from "./beaconCodec";
import * as BK from "./beaconKeys";
import beaconVectors from "./beaconVectors.json";
import * as CI from "./chatInbox";
import * as VM from "./chatMessageViewModels";
import { archivesToCopy } from "./conversationArchiveMigration";
import { hiddenListingsToMove } from "./hiddenListingsMigration";
import * as M from "./laneToShardMigration";
import { drainLegacyAcceptedCashuToken } from "./legacyAcceptedTokenDrain";
import type * as LQ from "./legacyLaneQueries";
import { legacyProofsToMarkSpent } from "./legacySpentProofs";
import * as LC from "./linkstrConfig";
import * as LA from "./listingAudience";
import * as MH from "./messageHelpers";
import * as MR from "./messageRows";
import { readNotificationOpenTarget } from "./notificationOpenTarget";
import { buildCashuPaymentRequestMessage } from "./paymentRequestMessage";
import { sanitizeExportFileName } from "./privateFileName";
import * as PM from "./privateImageMessage";
import { makePrivateFileUpload } from "./privateImageUpload";
import { isDisplayableProfilePictureUrl } from "./profileCache";
import { makeProfilePictureUpload } from "./profilePicture";
import { pushedWrapCopy } from "./pushedWrapCopy";
import * as RI from "./reactionInbox";
import { resolveLinkshuSeed } from "./resolveLinkshuSeed";
import { deliverSiteLogin, signSiteLogin } from "./siteLoginSigner";
import { NO_WRITE } from "./storeWrite";
import * as SI from "./syncedNostrIdentity";
import { overlayRowsToImport } from "./unknownSenderOverlayMigration";
const log = vi.hoisted(() => vi.fn());
vi.mock("../inspector/appLog", () => ({ reportAppLog: log }));
type Sp<S extends string> = S extends `${infer A} ${infer B}` ? A | Sp<B> : S;
function nulls<S extends string>(s: S): Record<Sp<S>, null>;
function nulls(s: string) {
  return Object.fromEntries(s.split(" ").map((k) => [k, null]));
}
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const is = (a: unknown, b: unknown) => expect(a).toBe(b);
const mo = (a: unknown, b: Record<string, unknown>) =>
  expect(a).toMatchObject(b);
const myPk = L.Pubkey.make(getPublicKey(createSecretKey(1)));
const peerPk = L.Pubkey.make(getPublicKey(createSecretKey(2)));
const othPk = L.Pubkey.make(getPublicKey(createSecretKey(3)));
const M1 = L.RumorId.make("a".repeat(64));
const M2 = L.RumorId.make("b".repeat(64));
const T0 = 1_700_000_100;
const NOON = Date.UTC(2026, 4, 12, 12) / 1000;
const msg = (
  id: string,
  at: number,
  dir: "in" | "out" = "in",
  content = `t ${id}`,
  ov: Partial<T.LocalNostrMessage> = {},
): T.LocalNostrMessage => ({
  id,
  contactId: "c1",
  content,
  createdAtSec: at,
  direction: dir,
  pubkey: dir === "out" ? myPk : peerPk,
  rumorId: `r-${id}`,
  status: "sent",
  wrapId: `w-${id}`,
  ...ov,
});
const reqTxt = (amount: number) =>
  buildCashuPaymentRequestMessage({
    amount,
    mintUrls: [],
    recipientNprofile: L.encodeNprofile(peerPk, []),
    requestId: PaymentRequestId.make("req-1"),
  });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
describe("chat, migrations, security & beacon", () => {
  it("handles chat inbox, reactions, viewModels, rows & listing audiences", () => {
    const recv = (
      ov: Partial<ConstructorParameters<typeof L.ChatMessageReceived>[0]> = {},
    ) =>
      new L.ChatMessageReceived({
        messageId: M1,
        from: peerPk,
        body: new L.TextBody({ text: "hello" }),
        replyTo: null,
        root: null,
        editOf: null,
        clientId: null,
        sentAt: L.UnixSeconds.make(T0),
        ...ov,
      });
    const chatH = (
      vis: number | null = null,
      msgs: T.LocalNostrMessage[] = [],
    ) => {
      const append = vi.fn((m: T.NewLocalNostrMessage) => {
        const id = `m-${msgs.length + 1}`;
        msgs.push({ ...m, id, status: m.status ?? "sent" });
        return { id, written: NO_WRITE };
      });
      const update = vi.fn((id: string, u: Partial<T.LocalNostrMessage>) => {
        const m = msgs.find((c) => c.id === id);
        if (m) Object.assign(m, u);
        return NO_WRITE;
      });
      const markDel = vi.fn((m: T.LocalNostrMessage) => {
        const s = msgs.find((c) => c.id === m.id);
        if (s) Object.assign(s, { content: "[deleted]", deletedAtSec: T0 + 5 });
        return NO_WRITE;
      });
      const ctx: CI.ChatInboxContext = {
        appendLocalNostrMessage: append,
        identitySinceSec: null,
        isBlockedPubkey: () => false,
        logPayStep: vi.fn(),
        messages: msgs,
        markLocalNostrMessageDeleted: markDel,
        resolveContactId: (p) => (p === peerPk ? "c1" : null),
        updateLocalNostrMessage: update,
        visibleSinceSec: vis,
        writtenOf: () => NO_WRITE,
      };
      return { append, ctx, markDel, msgs, update };
    };
    const h = chatH();
    const clId = L.ClientId.make("run");
    expect(
      CI.applyChatMessageReceived(recv({ clientId: clId }), h.ctx).inserted,
    ).not.toBeNull();
    is(
      CI.applyChatMessageReceived(
        recv({
          clientId: clId,
          messageId: M2,
          sentAt: L.UnixSeconds.make(T0 + 5),
        }),
        h.ctx,
      ).inserted,
      null,
    );
    is(h.msgs.length, 1);
    const [bef, wit] = [chatH(T0 + 1), chatH(T0)];
    CI.applyChatMessageReceived(recv(), bef.ctx);
    CI.applyChatMessageReceived(recv(), wit.ctx);
    eq([bef.append.mock.calls.length, wit.append.mock.calls.length], [0, 1]);
    const h1 = chatH();
    const edit = recv({
      messageId: M2,
      editOf: M1,
      body: new L.TextBody({ text: reqTxt(10_000) }),
      sentAt: L.UnixSeconds.make(T0 + 1),
    });
    const r10 = recv({ body: new L.TextBody({ text: reqTxt(10) }) });
    CI.applyChatMessageReceived(r10, h1.ctx);
    CI.applyChatMessageReceived(edit, h1.ctx);
    eq([h1.msgs[0]?.content, h1.update.mock.calls.length], [reqTxt(10), 0]);
    const h2 = chatH();
    CI.applyChatMessageReceived(edit, h2.ctx);
    eq(h2.msgs, []);
    CI.applyChatMessageReceived(r10, h2.ctx);
    is(h2.msgs[0]?.content, reqTxt(10));
    const delEv = new L.ChatMessageDeleted({
      deletionId: L.RumorId.make("e".repeat(64)),
      deleteOf: M1,
      from: peerPk,
      sentAt: L.UnixSeconds.make(T0 + 5),
    });
    const base = msg("m1", T0, "in", "hello", { rumorId: M1, wrapId: M1 });
    const hp = chatH(null, [{ ...base, content: reqTxt(21) }]);
    void CI.applyChatMessageDeletion(delEv, hp.ctx);
    eq([hp.markDel.mock.calls.length, hp.msgs[0]?.content], [0, reqTxt(21)]);
    const ho = chatH(null, [{ ...base, contactId: "c2", pubkey: othPk }]);
    void CI.applyChatMessageDeletion(delEv, ho.ctx);
    eq([ho.markDel.mock.calls.length, ho.msgs[0]?.content], [0, "hello"]);
    const reactH = (rx: T.LocalNostrReaction[] = []) => {
      const known = new Set(
        rx.flatMap(
          (r) => RI.storedReactionKey(r.reactorPubkey, r.wrapId) ?? [],
        ),
      );
      const sd: string[][] = [];
      const ret: [string, string][] = [];
      const append = vi.fn((r: T.NewLocalNostrReaction) => {
        const id = `r-${rx.length + 1}`;
        rx.push({ ...r, id, status: r.status ?? "sent" });
        const k = RI.storedReactionKey(r.reactorPubkey, r.wrapId);
        if (k) known.add(k);
        return { id, written: NO_WRITE };
      });
      const ctx: RI.ReactionInboxContext = {
        appendLocalNostrReaction: append,
        identitySinceSec: null,
        isBlockedPubkey: () => false,
        knownReactionKeys: known,
        messages: [
          msg("st", T0 - 10, "in", "hi", {
            rumorId: M1,
            wrapId: "c".repeat(64),
          }),
        ],
        myPubkey: myPk,
        reactions: rx,
        softDeleteLocalNostrReactionsByWrapIds: vi.fn(
          (ids: readonly string[]) => {
            sd.push([...ids]);
            for (const id of ids) {
              const i = rx.findIndex((r) => r.wrapId === id);
              if (i !== -1) rx.splice(i, 1);
            }
            return NO_WRITE;
          },
        ),
        state: RI.createReactionInboxSessionState(),
        storeRetractedReaction: (rid, pk) => {
          ret.push([rid, pk]);
          known.add(RI.reactionKey(pk, rid));
          return NO_WRITE;
        },
        updateLocalNostrReaction: vi.fn(() => NO_WRITE),
        visibleSinceSec: null,
      };
      return { append, ctx, rx, sd, ret };
    };
    const mine: T.LocalNostrReaction = {
      createdAtSec: 1,
      emoji: "👍",
      id: "r1",
      messageId: M1,
      reactorPubkey: peerPk,
      wrapId: M2,
    };
    const oth: T.LocalNostrReaction = {
      createdAtSec: 2,
      emoji: "❤️",
      id: "r2",
      messageId: M1,
      reactorPubkey: othPk,
      wrapId: "d".repeat(64),
    };
    const rh1 = reactH([mine, oth]);
    RI.processReactionInboxEvent(
      new L.ReactionRetracted({
        reactionIds: [M2, L.RumorId.make("d".repeat(64))],
        from: peerPk,
        sentAt: L.UnixSeconds.make(T0),
      }),
      rh1.ctx,
    );
    eq([rh1.sd, rh1.rx, rh1.ret], [[[M2]], [oth], []]);
    const rh2 = reactH();
    RI.processReactionInboxEvent(
      new L.ReactionRetracted({
        reactionIds: [M2],
        from: peerPk,
        sentAt: L.UnixSeconds.make(T0),
      }),
      rh2.ctx,
    );
    RI.processReactionInboxEvent(
      new L.OwnReactionConfirmed({
        reactionId: M2,
        target: M1,
        emoji: L.Emoji.make("👍"),
        clientId: null,
        sentAt: L.UnixSeconds.make(T0),
      }),
      rh2.ctx,
    );
    eq([rh2.append.mock.calls.length, rh2.rx[0]?.reactorPubkey], [1, myPk]);
    const rq = reqTxt(10);
    const conv = () => [
      msg("a", NOON, "out"),
      msg("b", NOON + 600, "in"),
      msg("request", NOON + 1200, "in", rq),
      msg("c", NOON + 1800, "out"),
    ];
    const inp = (
      ov: Partial<VM.ChatMessageViewModelInputs> = {},
    ): VM.ChatMessageViewModelInputs => ({
      bankPaymentOfferMessages: [],
      cashuBalanceAfterMelt: 100,
      cashuIsBusy: false,
      chatMessages: conv(),
      chatOwnPubkeyHex: myPk,
      formatDisplayedAmountText: (a) => `${a} sat`,
      lang: "en",
      peerSeenSinceSec: 0,
      peerSeenUpToSec: 0,
      reactionsByMessageId: new Map(),
      receivedSatByRequestId: new Map(),
      t: (k) => k,
      ...ov,
    });
    const diff = (
      a: readonly VM.ChatMessageViewModel[],
      b: readonly VM.ChatMessageViewModel[],
    ) => {
      const m = new Map(a.map((v) => [v.message.id, v]));
      return b
        .filter((v) => m.get(v.message.id) !== v)
        .map((v) => v.message.id);
    };
    const build = VM.createChatMessageViewModelsBuilder();
    const bld = VM.buildChatMessageViewModels;
    const f = build(inp());
    is(bld(inp(), f), f);
    const rxb: T.LocalNostrReaction = {
      createdAtSec: NOON + 2000,
      emoji: "👍",
      id: "rx-b",
      messageId: "r-b",
      reactorPubkey: peerPk,
      wrapId: "rw-b",
    };
    eq(
      diff(f, build(inp({ reactionsByMessageId: new Map([["r-b", [rxb]]]) }))),
      ["b"],
    );
    eq(
      diff(
        f,
        bld(inp({ chatMessages: [...conv(), msg("d", NOON + 2400, "in")] }), f),
      ),
      ["d"],
    );
    const j = bld(
      inp({ chatMessages: [...conv(), msg("d", NOON + 1810, "out")] }),
      f,
    );
    eq(diff(f, j), ["c", "d"]);
    mo(j.at(-2), { groupPosition: "first", showTime: false });
    const pf = bld(
      inp({
        chatMessages: conv().map((m) =>
          m.id === "a" ? { ...m, status: "pending" as const } : m,
        ),
      }),
    );
    eq(diff(pf, bld(inp(), pf)), ["a"]);
    const seen = bld(
      inp({ peerSeenSinceSec: NOON - 1, peerSeenUpToSec: NOON + 1 }),
      f,
    );
    eq([diff(f, seen), seen[0]?.isSeen], [["a"], true]);
    const busy = bld(inp({ cashuIsBusy: true }), f);
    eq(diff(f, busy), ["request"]);
    is(bld(inp({ cashuIsBusy: true, cashuBalanceAfterMelt: 1 }), busy), busy);
    const cs = bld(inp({ lang: "cs" }), f);
    eq(diff(f, cs), ["a", "b", "request", "c"]);
    expect(cs[0]?.timeText).not.toBe(f[0]?.timeText);
    const npub = nip19.npubEncode(peerPk);
    const [vm] = bld(
      inp({
        chatMessages: [
          msg(
            "a",
            NOON,
            "in",
            `see https://example.com/a, ${npub} cashuAbc end`,
          ),
        ],
      }),
    );
    eq(vm?.inlineEntities, [
      { kind: "text", text: "see " },
      {
        kind: "link",
        start: 4,
        url: "https://example.com/a",
        displayText: "https://example.com/a",
        trailingText: ",",
      },
      { kind: "text", text: " " },
      { kind: "npub", start: 27, text: npub, npub },
      { kind: "text", text: " " },
      { kind: "token", start: 28 + npub.length, text: "cashuAbc" },
      { kind: "text", text: " end" },
    ]);
    is(vm?.linkPreviewUrl, "https://example.com/a");
    is(
      bld(
        inp({
          chatMessages: [
            msg("a", NOON, "in", "https://example.com", {
              deletedAtSec: NOON + 1,
            }),
          ],
        }),
      )[0]?.linkPreviewUrl,
      null,
    );
    mo(
      bld(
        inp({
          chatMessages: [
            msg("a", NOON, "in", "[[linky:identity-change:custom:100]]"),
          ],
        }),
      )[0],
      { isIdentityChange: true, showTime: false },
    );
    const vms = bld(
      inp({
        chatMessages: [
          msg("a", NOON, "out"),
          msg("b", NOON + 10, "out", "ed", { isEdited: true }),
          msg("c", NOON + 70, "out", "p", { status: "pending" }),
          msg("d", NOON + 80, "in"),
          msg("e", NOON + 86_400, "in"),
        ],
      }),
    );
    eq(
      vms.map((v) => [
        v.daySeparatorLabel !== null,
        v.groupPosition,
        v.showTime,
      ]),
      [
        [true, "first", false],
        [false, "middle", true],
        [false, "last", true],
        [false, "single", true],
        [true, "single", true],
      ],
    );
    is(vms[0]?.timeText, "");
    expect(vms[1]?.timeText).toMatch(/ · chatEdited$/);
    expect(vms[2]?.timeText).toMatch(/ · chatPendingShort$/);
    const delM = (id: string, rumorId: string) =>
      msg(id, 5, "in", "[deleted]", {
        deletedAtSec: 5,
        rumorId,
        wrapId: rumorId,
      });
    eq(
      MH.dedupeNostrMessagesByPriority([
        msg("1", 1, "out", rq),
        msg("2", 2, "in", rq),
        delM("3", "r-1"),
        delM("4", "r-2"),
      ]).map((m) => [m.content, m.deletedAtSec]),
      [
        [rq, undefined],
        [rq, undefined],
      ],
    );
    const sh = { clientId: "cf" };
    eq(
      MH.dedupeChatMessages([
        msg("1", 1, "in", "x", sh),
        msg("2", 2, "in", "x", sh),
        msg("3", 3, "in", "x", { ...sh, contactId: "c2" }),
        msg("4", 4, "out", "x", sh),
      ]).map((m) => m.id),
      ["1", "3", "4"],
    );
    const cid = LS.createId<"Contact">();
    const cv = LS.directConversationIdFor(cid);
    const bad = Number.MAX_SAFE_INTEGER + 2;
    const nw = {
      contactId: cid,
      direction: "in" as const,
      content: "hi",
      wrapId: "w",
      rumorId: null,
      pubkey: "",
    };
    is(
      MR.toMessageWriteRow(
        LS.createId<"Message">(),
        cv,
        { ...nw, createdAtSec: bad },
        "w",
      ),
      null,
    );
    const rw = MR.toMessageWriteRow(
      LS.createId<"Message">(),
      cv,
      {
        ...nw,
        createdAtSec: 1_700_000_001,
        editedAtSec: bad,
        deletedAtSec: bad,
      },
      "w",
    );
    eq([rw?.editedAtSec, rw?.deletedAtSec], [undefined, undefined]);
    eq(MR.toMessagePatch({ id: "m", editedAtSec: bad }), { editedAtSec: null });
    const leg = MR.normalizeLegacyLocalMessage({
      contactId: cid,
      direction: "out",
      content: "old",
      createdAtSec: "7",
    });
    eq([leg?.wrapId.startsWith("legacy:"), leg?.createdAtSec], [true, 7]);
    is(MR.normalizeLegacyLocalMessage({ direction: "out" }), null);
    const LN = nulls("description image priceByAgreement audience pausedAtSec");
    const rec = (ov: Partial<LS.ListingRecord> = {}): LS.ListingRecord => ({
      ...LN,
      id: LS.createId<"Listing">(),
      createdAtSec: 100,
      side: "offer",
      title: "Eggs",
      amount: "90",
      currency: "CZK",
      unit: "ks",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      ownerId: LS.OwnerId.orThrow(LS.createId()),
      ...ov,
    });
    const lst = (id: string, reach?: "network") =>
      new L.Listing({
        id,
        side: "offer",
        title: id,
        amount: L.ListingAmount.make("1"),
        currency: L.ListingCurrency.make("CZK"),
        unit: "ks",
        ...(reach ? { reach } : {}),
      });
    const draft = (ov: Partial<Parameters<typeof LA.buildListingsDraft>[0]>) =>
      LA.buildListingsDraft({
        records: [],
        cash: null,
        proxyPaymentCurrencies: null,
        recipients: [],
        peerDocuments: {},
        passOn: true,
        hidden: new Set(),
        ...ov,
      });
    const [bob, car, dav] = [
      makeIdentity().pubkey,
      makeIdentity().pubkey,
      makeIdentity().pubkey,
    ];
    is(LA.listingAudienceOfRecord({ audience: '{"kind":"everyone"}' }), null);
    const d1 = draft({
      records: [rec({ audience: '{"kind":"everyone"}' })],
      recipients: [{ pubkey: bob, groups: [] }],
    });
    eq([d1.document.listings, d1.audiences], [[], []]);
    const d2 = draft({
      recipients: [{ pubkey: bob, groups: [] }],
      peerDocuments: {
        [bob]: {
          updatedAt: 10,
          document: new L.ListingsDocument({
            listings: [lst("kolo", "network"), lst("contacts-only")],
            passedOn: [
              new L.SharedListing({ author: dav, listing: lst("far") }),
            ],
          }),
        },
        [car]: {
          updatedAt: 20,
          document: new L.ListingsDocument({
            listings: [lst("old", "network")],
          }),
        },
      },
    });
    eq(d2.document.passedOn, [
      new L.SharedListing({ author: bob, listing: lst("kolo", "network") }),
    ]);
    const [au, mb, ou, bl] = [
      makeIdentity(),
      makeIdentity(),
      makeIdentity(),
      makeIdentity(),
    ];
    const cRow = (
      id: ReturnType<typeof makeIdentity>,
      groupName: string | null,
    ) => ({
      npub: L.encodeNpub(id.pubkey),
      groupName,
      groupNamesJson: null,
      archivedAtSec: null,
    });
    const recs = LA.listingsRecipients(
      [cRow(mb, "Fam"), cRow(ou, null), cRow(bl, "Fam")],
      [bl.pubkey],
      au.pubkey,
    );
    const d3 = draft({
      records: [
        rec({ title: "All" }),
        rec({
          title: "Fam",
          audience: LA.listingAudienceColumn({ kind: "group", group: "Fam" }),
        }),
      ],
      recipients: recs,
    });
    eq(d3.recipients, [mb.pubkey, ou.pubkey].sort());
    eq(
      d3.document.listings.map((l) => l.title),
      ["All"],
    );
    eq(
      d3.audiences.map((a) => [a.listings.map((l) => l.title), a.recipients]),
      [[["Fam"], [mb.pubkey]]],
    );
  });
  it("migrates lanes, overlays, spent proofs, drained tokens, archives, and hidden listings", async () => {
    const mkO = (n: number) =>
      E.createAppOwner(E.OwnerSecret.orThrow(new Uint8Array(32).fill(n)));
    const [app, lA, lB, fg] = [mkO(1), mkO(2), mkO(3), mkO(9)];
    const iso = (n: number) =>
      E.DateIso.orThrow(new Date(n * 1000).toISOString());
    const sys = (o: E.AppOwner, t: number) => ({
      ownerId: o.id,
      createdAt: iso(t),
      updatedAt: iso(t),
      isDeleted: null,
    });
    const k = (v: string) => LS.NonEmptyString1000.orThrow(v);
    const s = (v: string) => LS.NonEmptyString100.orThrow(v);
    const p = (v: number) => E.PositiveInt.orThrow(v);
    const CN = nulls(
      "name nameSetByUser npub lnAddress lnAddressSetByUser groupName groupNamesJson archivedAtSec hiddenListingIdsJson chatLastSeenAtSec chatPeerSeenSinceSec chatPeerSeenAtSec",
    );
    const MN = nulls(
      "rumorId pubkey clientId status localOnly replyToId replyToContent rootMessageId editedAtSec editedFromId isEdited originalContent",
    );
    const TN = nulls(
      "fee category method phase note detailsJson iconKind contactId mint unit error pendingLabel",
    );
    const KN = nulls("originalTokenText rawToken mint unit amount state error");
    const contact = (
      o: E.AppOwner,
      ov: Partial<LQ.LegacyContactRow> = {},
    ): LQ.LegacyContactRow => ({
      id: LS.createId<"Contact">(),
      ...CN,
      ...sys(o, 100),
      ...ov,
    });
    const lMsg = (
      o: E.AppOwner,
      contactId: LQ.LegacyContactRow["id"],
      ov: Partial<LQ.NostrMessageRow> = {},
    ): LQ.NostrMessageRow => ({
      id: LS.createId<"NostrMessage">(),
      contactId,
      direction: s("in"),
      content: LS.NonEmptyString.orThrow("hi"),
      wrapId: k(`w-${Math.random()}`),
      createdAtSec: p(1_700_000_000),
      ...MN,
      ...sys(o, 110),
      ...ov,
    });
    const react = (o: E.AppOwner, id: string): LQ.NostrReactionRow => ({
      id: LS.createId<"NostrReaction">(),
      messageId: k(id),
      reactorPubkey: k("ab".repeat(32)),
      emoji: s("+"),
      createdAtSec: p(1_700_000_001),
      wrapId: k(`w-${Math.random()}`),
      clientId: null,
      status: null,
      ...sys(o, 120),
    });
    const tx = (
      o: E.AppOwner,
      ov: Partial<LQ.TransactionRow> = {},
    ): LQ.TransactionRow => ({
      id: LS.createId<"Transaction">(),
      createdAtSec: p(1_700_000_000),
      direction: s("out"),
      status: s("ok"),
      amount: p(21),
      ...TN,
      ...sys(o, 130),
      ...ov,
    });
    const ident = (
      o: E.AppOwner,
      nsec: string,
      t: number,
    ): LQ.NostrIdentityRow => ({
      id: LS.createId<"NostrIdentity">(),
      nsec: k(nsec),
      npub: null,
      source: s("derived"),
      switchedAtSec: null,
      ...sys(o, t),
    });
    const tok = (
      o: E.AppOwner,
      val: string,
      ov: Partial<LQ.CashuTokenRow> = {},
    ): LQ.CashuTokenRow => ({
      id: LS.createId<"CashuToken">(),
      token: LS.NonEmptyString.orThrow(val),
      ...KN,
      ...sys(o, 140),
      ...ov,
    });
    const meta = (o: E.AppOwner, sc: string, val: string): LQ.OwnerMetaRow => ({
      id: LS.createId<"OwnerMeta">(),
      scope: s(sc),
      value: k(val),
      ...sys(o, 150),
    });
    const EMPTY: M.LegacyLaneSnapshot = {
      contacts: [],
      messages: [],
      reactions: [],
      tokens: [],
      proofs: [],
      operations: [],
      transactions: [],
      identities: [],
      ownerMeta: [],
    };
    const OWN = new Set<string>([app.id, lA.id, lB.id]);
    const setup = (opts: { readonly holdSync?: boolean } = {}) => {
      const db = LS.makeInMemoryShardDb<LS.LinkyDbSchema>(
        LS.linkyTableColumns,
        opts,
      );
      const store = LS.createLinkyStore(db, app);
      const ingTok = vi.fn<
        (r: ReadonlyArray<LSH.LegacyTokenRow>) => Promise<void>
      >(() => Promise.resolve());
      const run = (sn: Partial<M.LegacyLaneSnapshot>, done = false) =>
        M.runLaneToShardMigration({
          store,
          snapshot: { ...EMPTY, ...sn },
          legacyOwnerIds: OWN,
          ingestLegacyTokens: ingTok,
          alreadyIngested: done,
        });
      const rows = <S extends LS.LinkyScope, T extends LS.TableOf<S>>(
        sc: S,
        t: T,
      ) => Effect.runSync(store.rows(sc, t));
      return { db, store, ingTok, run, rows };
    };
    const h = setup();
    const ch = contact(lA, {
      name: k("Alice"),
      chatLastSeenAtSec: p(50),
      archivedAtSec: p(60),
    });
    const [bob, car] = [
      contact(lB, { name: k("Bob") }),
      contact(lB, { name: k("Carol") }),
    ];
    const m1 = lMsg(lA, car.id, { rumorId: k("r-1") });
    const cid = LS.createId<"Contact">();
    const full = contact(lA, { id: cid, name: k("Old"), npub: k("npub1full") });
    const ph = contact(lB, { id: cid, name: k("New"), ...sys(lB, 200) });
    const rep = await h.run({
      contacts: [ch, bob, car, ph, full, contact(fg)],
      messages: [m1],
      reactions: [react(lB, "r-1"), react(lB, "missing")],
      transactions: [
        tx(lA, { category: s("contacts") }),
        tx(lA, { category: s("lightning"), phase: s("melt") }),
        tx(lA, { method: s("cashu_receive") }),
      ],
      identities: [
        ident(lA, "nsec1old", 100),
        ident(lB, "nsec1new", 300),
        ident(app, "nsec1mid", 200),
      ],
      tokens: [
        tok(lA, "cashuAok", { state: s("accepted") }),
        tok(lA, "cashuAdel", { isDeleted: 1 }),
      ],
    });
    const cs = h.rows("contacts", "contact");
    eq(cs.map((r) => r.name).sort(), ["Alice", "Bob", "Carol", "New"]);
    eq(
      [
        cs.find((r) => r.id === cid)?.npub,
        cs.find((r) => r.id === ch.id)?.archivedAtSec,
        "chatLastSeenAtSec" in (cs[0] ?? {}),
      ],
      ["npub1full", 60, false],
    );
    const convs = h.rows("messages", "conversation");
    const [cId, mId] = [
      LS.directConversationIdFor(ch.id),
      LS.directConversationIdFor(car.id),
    ];
    is(convs.length, 2);
    mo(
      convs.find((r) => r.id === cId),
      {
        kind: "direct",
        contactId: ch.id,
        lastSeenAtSec: 50,
        archivedAtSec: 60,
      },
    );
    is(convs.find((r) => r.id === mId)?.lastSeenAtSec, null);
    const [st] = h.rows("messages", "message");
    mo(st, { id: m1.id, conversationId: mId, content: "hi" });
    is("contactId" in (st ?? {}), false);
    eq(
      h.rows("messages", "reaction").map((r) => r.conversationId),
      [mId],
    );
    const txs = h.rows("transactions", "transaction");
    eq(txs.map((r) => r.method).sort(), [
      "cashu_chat",
      "cashu_receive",
      "lightning_invoice",
    ]);
    for (const r of txs) is("category" in r, false);
    expect(h.rows("identity", "nostrIdentity")).toMatchObject([
      { id: LS.activeNostrIdentityId, nsec: "nsec1new" },
    ]);
    eq(
      h.ingTok.mock.calls[0]?.[0].map((r) => r.tokenText),
      ["cashuAok"],
    );
    const cnt = (t: string) => rep.counts.find((c) => c.table === t);
    mo(cnt("conversation"), { ingested: 2, skipped: 0 });
    mo(cnt("reaction"), { ingested: 1, skipped: 1 });
    mo(cnt("cashuToken"), { ingested: 1, skipped: 1 });
    eq(
      M.readLegacyLaneIndexes(
        [
          meta(app, "contacts", '{"index":2}'),
          meta(app, "cashu", "cashu-1"),
          meta(app, "messages", '{"index":1}'),
          meta(lA, "transactions", '{"index":7}'),
        ],
        app.id,
      ),
      { contacts: 2, cashu: 1, messages: 1, transactions: 0 },
    );
    const sy = setup({ holdSync: true });
    const wr: LS.Mutation[] = [];
    const o1 = sy.db.mutate;
    vi.spyOn(sy.db, "mutate").mockImplementation((m) => (wr.push(...m), o1(m)));
    const peer = contact(lA, { name: k("Alice") });
    const pend = sy.run({ contacts: [peer] });
    await new Promise((r) => setTimeout(r));
    eq(wr, []);
    await Effect.runPromise(
      sy.db.mutate([
        {
          kind: "upsert",
          table: "contact",
          owner: sy.store.shardOwner("contacts", 0),
          row: { id: peer.id, name: k("Ed") },
        },
      ]),
    );
    for (const o of Effect.runSync(sy.store.syncOwners()))
      sy.db.finishSync(o.id);
    is((await pend).counts.find((c) => c.table === "contact")?.ingested, 0);
    eq(
      sy.rows("contacts", "contact").map((r) => r.name),
      ["Ed"],
    );
    is(
      (await sy.run({ contacts: [peer] })).counts.find(
        (c) => c.table === "contact",
      )?.ingested,
      0,
    );
    const [mig, fr] = [setup(), setup()];
    for (let i = 0; i < 3; i += 1)
      await Effect.runPromise(mig.store.rotate("contacts"));
    const w2: LS.Mutation[] = [];
    const o2 = fr.db.mutate;
    vi.spyOn(fr.db, "mutate").mockImplementation((m) => (w2.push(...m), o2(m)));
    await fr.run({});
    await Effect.runPromise(mig.db.mutate(w2));
    eq([Effect.runSync(mig.store.activeIndex("contacts")), w2], [3, []]);
    const ed = setup();
    const p2 = contact(lA, { name: k("First") });
    await ed.run({ contacts: [p2] });
    const lat = {
      ...p2,
      name: k("Ren"),
      updatedAt: iso((Date.now() + 20) / 1000),
    };
    await ed.run({ contacts: [lat] });
    is(ed.rows("contacts", "contact")[0]?.name, "Ren");
    await new Promise((r) => setTimeout(r, 50));
    await Effect.runPromise(
      ed.store.update("contacts", "contact", p2.id, { name: k("Shard") }),
    );
    await ed.run({ contacts: [lat] });
    is(ed.rows("contacts", "contact")[0]?.name, "Shard");
    const f = setup();
    for (let i = 0; i < 4; i += 1) {
      await Effect.runPromise(f.store.rotate("messages"));
      await Effect.runPromise(f.store.rotate("transactions"));
    }
    const p3 = contact(lA);
    const sn = {
      contacts: [p3],
      messages: Array.from({ length: 200 }, () => lMsg(lA, p3.id)),
      transactions: [tx(lA)],
    };
    await f.run(sn, true);
    eq(
      [
        f.rows("messages", "message").length,
        f.rows("messages", "conversation").length,
        f.rows("transactions", "transaction").length,
        Effect.runSync(f.store.activeIndex("messages")),
      ],
      [0, 0, 0, 4],
    );
    eq(
      f.rows("contacts", "contact").map((r) => r.id),
      [p3.id],
    );
    await f.run(sn);
    eq(
      [
        f.rows("messages", "message").length,
        Effect.runSync(f.store.activeIndex("messages")),
      ],
      [200, 5],
    );
    const [unk, blk] = ["a1".repeat(32), "b0".repeat(32)];
    const rid = L.RumorId.make("c".repeat(64));
    const ent = (ov: Record<string, unknown>) => ({
      id: "loc",
      contactId: `${UNK}${unk}`,
      direction: "in",
      content: "hi",
      wrapId: rid,
      rumorId: rid,
      pubkey: unk,
      createdAtSec: 100,
      status: "sent",
      ...ov,
    });
    eq(
      overlayRowsToImport(
        [
          ent({}),
          ent({ contactId: `${UNK}${blk}` }),
          ent({ contactId: "bad" }),
          ent({ content: "" }),
        ],
        (x) => x === blk,
      ),
      [
        {
          id: LS.nostrMessageIdFor(rid),
          peerPubkey: unk,
          direction: "in",
          content: "hi",
          wrapId: rid,
          rumorId: rid,
          pubkey: unk,
          createdAtSec: 100,
          status: "sent",
        },
      ],
    );
    const [po] = overlayRowsToImport(
      [ent({ direction: "out", rumorId: null, wrapId: "pending:x" })],
      () => false,
    );
    eq(
      [Boolean(po && LS.MessageId.fromUnknown(po.id).ok), po?.direction],
      [true, "out"],
    );
    const [own, oth] = [
      makeTestLinkyStore(1).appOwner.id,
      makeTestLinkyStore(2).appOwner.id,
    ];
    const os = new Set([own]);
    const pid = LS.createId<"CashuProof">();
    const av = { id: pid, ownerId: own, state: "available" };
    const [hd, sp, frp] = [
      { ...av, state: "held" },
      { ...av, state: "spent" },
      { ...av, ownerId: oth },
    ];
    const sr = [
      { id: pid, state: "available" },
      { id: pid, state: "spent" },
    ];
    eq(legacyProofsToMarkSpent([av, hd, sp, frp], sr, os), [av, hd]);
    eq(
      [
        legacyProofsToMarkSpent([sp], sr, os),
        legacyProofsToMarkSpent([av], [{ id: pid, state: "held" }], os),
        legacyProofsToMarkSpent([av], sr, new Set()),
      ],
      [[], [], []],
    );
    const KEY = "linky.lastAcceptedCashuToken.v1";
    const mint = LSH.parseMintUrl("https://mint.example")!;
    const rcpt = Schema.decodeUnknownSync(LSH.ReceiveReceipt)({
      amount: 21,
      mint: "https://mint.example",
      operationId: "op-1",
      tokenText: "cashuBdrained",
      unit: "sat",
    });
    const { kv } = memoryKv();
    const rx: string[] = [];
    kv.setItem(KEY, " cashuBrem ");
    await drainLegacyAcceptedCashuToken(
      kv,
      (t) => (rx.push(t), Promise.resolve(Result.succeed(rcpt))),
    );
    eq([rx, kv.getItem(KEY)], [["cashuBrem"], null]);
    kv.setItem(KEY, "cashuBretry");
    await drainLegacyAcceptedCashuToken(kv, () =>
      Promise.resolve(
        Result.fail(new LSH.MintUnreachable({ detail: null, mint })),
      ),
    );
    is(kv.getItem(KEY), "cashuBretry");
    const mkA = () => {
      const { store } = makeTestLinkyStore();
      const [csR, vsR] = [
        LS.makeContactsRepository(store),
        LS.makeConversationsRepository(store),
      ];
      const add = async (at: number | null) => {
        const id = LS.createId<"Contact">();
        await Effect.runPromise(csR.insert({ id }));
        const chR = await Effect.runPromise(vsR.ensureDirect(id));
        if (at !== null)
          await Effect.runPromise(vsR.update(chR.id, { archivedAtSec: at }));
        return id;
      };
      const plan = async () =>
        archivesToCopy(
          await Effect.runPromise(csR.all),
          await Effect.runPromise(vsR.all),
        ).map(({ contactId, archivedAtSec }) => ({ contactId, archivedAtSec }));
      return { csR, add, plan };
    };
    const s1 = mkA();
    const a1 = await s1.add(100);
    await s1.add(null);
    eq(await s1.plan(), [{ contactId: a1, archivedAtSec: 100 }]);
    const s2 = mkA();
    const a2 = await s2.add(100);
    await Effect.runPromise(s2.csR.archive(a2, 100));
    await Effect.runPromise(s2.csR.unarchive(a2));
    eq(await s2.plan(), []);
    const [A, S] = [
      L.Pubkey.make("32".repeat(32)),
      L.Pubkey.make("3b".repeat(32)),
    ];
    const [cA, cB, cP] = [
      LS.createId<"Contact">(),
      LS.createId<"Contact">(),
      LS.createId<"Contact">(),
    ];
    eq(
      hiddenListingsToMove(
        [
          `${A}:eggs`,
          `${A}:a:b`,
          `${S}:milk`,
          "eggs",
          `${A}:`,
          `${A}:${"x".repeat(1001)}`,
        ],
        [
          { id: cA, npub: L.encodeNpub(A), hiddenListingIdsJson: '["bike"]' },
          { id: cB, npub: null, hiddenListingIdsJson: '["lamp"]' },
          { id: cP, npub: null, hiddenListingIdsJson: null },
        ],
      ),
      {
        moves: [
          { author: A, listingId: "eggs" },
          { author: A, listingId: "a:b" },
          { author: S, listingId: "milk" },
          { author: A, listingId: "bike" },
        ],
        contactsToClear: [cA],
      },
    );
  });
  it("handles wraps/cursors/push/identity, account setup/seeds/login, private images, avatars & beacon", async () => {
    vi.useFakeTimers();
    const [DAY, D1] = [86_400, 20_000];
    const alice = makeIdentity().pubkey;
    const w = (n: number) => L.WrapId.make(n.toString(16).padStart(64, "0"));
    const open = (kv: ReturnType<typeof memoryKv>["kv"]) =>
      Effect.runSync(
        Effect.provide(L.HandledWrapStore, LC.kvHandledWrapStore(kv, alice)),
      );
    const { items, kv } = memoryKv();
    const s1 = open(kv);
    Effect.runSync(s1.record(w(1), L.UnixSeconds.make(D1 * DAY)));
    Effect.runSync(s1.record(w(2), L.UnixSeconds.make(D1 * DAY + 3600)));
    Effect.runSync(s1.record(w(3), L.UnixSeconds.make((D1 + 1) * DAY)));
    is(items.size, 0);
    await vi.advanceTimersByTimeAsync(LC.HANDLED_WRAPS_FLUSH_DELAY_MS);
    const pfx = LC.handledWrapsKeyPrefix(alice);
    eq(Object.fromEntries(items), {
      [`${pfx}${D1}`]: `${w(1)} ${w(2)}`,
      [`${pfx}${D1 + 1}`]: w(3),
    });
    const { kv: kv2 } = memoryKv();
    Effect.runSync(open(kv2).record(w(1), L.UnixSeconds.make(D1 * DAY)));
    Effect.runSync(open(kv2).record(w(2), L.UnixSeconds.make(D1 * DAY)));
    await vi.advanceTimersByTimeAsync(LC.HANDLED_WRAPS_FLUSH_DELAY_MS);
    const re = open(kv2);
    eq(
      [Effect.runSync(re.has(w(1))), Effect.runSync(re.has(w(2)))],
      [true, true],
    );
    const pk = L.Pubkey.make("a1".repeat(32));
    const at = (o: number) => L.UnixSeconds.make(1_790_000_000 + o);
    const curH = (loc?: L.UnixSeconds, init?: L.UnixSeconds) => {
      const m = new Map<string, string>();
      const writes: L.UnixSeconds[] = [];
      if (loc !== undefined) m.set(LC.localInboxCursorKey(pk), String(loc));
      let sc: L.UnixSeconds | null = init ?? null;
      const cursors: LS.InboxCursorsRepository = {
        get: () => Effect.sync(() => sc),
        set: (_, c) => Effect.sync(() => void ((sc = c), writes.push(c))),
      };
      const storage = {
        getItem: (k: string) => m.get(k) ?? null,
        setItem: (k: string, v: string) => m.set(k, v),
      };
      return {
        store: Effect.runSync(
          Effect.provide(
            L.InboxCursorStore,
            LC.syncedInboxCursorStore({ pubkey: pk, storage, cursors }),
          ),
        ),
        writes,
      };
    };
    eq(
      [
        Effect.runSync(curH(at(100), at(0)).store.load),
        Effect.runSync(curH(at(0), at(100)).store.load),
      ],
      [at(100), at(100)],
    );
    const low = curH(undefined, at(10 * DAY));
    Effect.runSync(low.store.save(at(0)));
    eq(low.writes, []);
    const [me, peer] = [makeIdentity(), makeIdentity()];
    const copy = (content: string) => {
      const raw = JSON.parse(
        JSON.stringify(
          wrapEvent(
            {
              pubkey: peer.pubkey,
              created_at: 1_754_000_000,
              kind: 14,
              tags: [["p", me.pubkey]],
              content,
            },
            peer.secretKey,
            me.pubkey,
          ),
        ),
      );
      return pushedWrapCopy(L.decodeWrapForIdentity(raw, me.secretKey), {
        language: "cs",
        operatorPubkey: null,
      });
    };
    eq(copy("Ahoj 👋"), {
      body: "Ahoj 👋",
      isCashu: false,
      isPaymentNotice: false,
      senderPubkey: peer.pubkey,
    });
    is(copy("a".repeat(200))?.body, `${"a".repeat(140)}…`);
    mo(copy(buildCashuToken()), { body: "Přijali jste peníze", isCashu: true });
    is(
      pushedWrapCopy(L.decodeWrapForIdentity({}, me.secretKey), {
        language: "en",
        operatorPubkey: null,
      }),
      null,
    );
    const data = {
      outerEventId: "a".repeat(64),
      recipientPubkey: me.pubkey,
      relayHints: ["wss://x.ex"],
    };
    const want = {
      outerEventId: data.outerEventId,
      recipientPubkey: me.pubkey,
      senderPubkey: null,
    };
    eq(
      [
        readNotificationOpenTarget(data),
        readNotificationOpenTarget(JSON.stringify(data)),
      ],
      [want, want],
    );
    const idR = (
      ov: Partial<LS.NostrIdentityRecord> = {},
    ): LS.NostrIdentityRecord => ({
      id: LS.activeNostrIdentityId,
      nsec: "nsec1abc",
      npub: null,
      source: null,
      switchedAtSec: null,
      ownerId: LS.OwnerId.orThrow("AAAAAAAAAAAAAAAAAAAAAA"),
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      ...ov,
    });
    eq(SI.toSyncedNostrIdentity(idR()), {
      nsec: "nsec1abc",
      npub: null,
      source: "custom",
      switchedAtSec: null,
    });
    eq(
      SI.toSyncedNostrIdentity(
        idR({ npub: "npub1xyz", source: "derived", switchedAtSec: 123 }),
      ),
      {
        nsec: "nsec1abc",
        npub: "npub1xyz",
        source: "derived",
        switchedAtSec: 123,
      },
    );
    is(SI.toSyncedNostrIdentity(idR({ nsec: null })), null);
    const sy = {
      nsec: "nsec1abc",
      npub: null,
      source: "custom" as const,
      switchedAtSec: 100,
    };
    const lo = {
      nsec: " nsec1abc ",
      source: "custom" as const,
      switchedAtSec: 100,
    };
    eq(
      [
        SI.syncedNostrIdentityMatchesLocal(sy, lo),
        SI.syncedNostrIdentityMatchesLocal(
          { ...sy, switchedAtSec: null },
          { ...lo, switchedAtSec: null },
        ),
        SI.syncedNostrIdentityMatchesLocal(sy, { ...lo, nsec: "nsec1other" }),
        SI.syncedNostrIdentityMatchesLocal(sy, { ...lo, switchedAtSec: 200 }),
      ],
      [true, true, false, false],
    );
    const storeP = (
      drop?: string,
      after: (m: Map<string, string>) => void = () => {},
    ) => {
      const m = new Map<string, string>();
      const { items: kvItems, kv: k } = memoryKv();
      let held = false;
      const id = makeIdentitySecrets({
        store: {
          read: (x) => Promise.resolve(m.get(x) ?? null),
          writeSet: (e) => {
            for (const [x, v] of Object.entries(e)) if (x !== drop) m.set(x, v);
            held ||= m.has("linky.nostr_nsec");
            after(m);
            return Promise.resolve();
          },
          remove: (x) => Promise.resolve(void m.delete(x)),
        },
        kv: k,
        wipeSeedBoundState: () => Promise.resolve(),
      });
      const read = (x: string): Promise<SecretRead> =>
        Promise.resolve(
          m.has(x) ? { _tag: "Found", value: m.get(x)! } : { _tag: "Missing" },
        );
      return {
        items: m,
        kvItems,
        kv: k,
        held: () => held,
        ports: testPlatformPorts({ kv: k, secrets: { ...id, read } }),
      };
    };
    const dr = (await AS.draftNewAccount("en"))!;
    const secrets = (await AS.identitySecretsFromSlip39(
      dr.nsec,
      dr.slip39Seed,
    ))!;
    const owner = LS.appOwnerFromMnemonic(secrets.appMnemonic)!;
    eq(await AS.parseRestoreInput(""), { _tag: "Empty" });
    eq(await AS.parseRestoreInput("bad"), { _tag: "Invalid" });
    eq(await AS.parseRestoreInput(`  ${dr.slip39Seed}\n`), {
      _tag: "Valid",
      secrets,
    });
    const [cP, rP] = [storeP(), storeP()];
    await AS.adoptAccount(cP.ports, secrets, { restored: false });
    await AS.adoptAccount(rP.ports, secrets, { restored: true });
    eq(
      [
        cP.items.get("linky.nostr_nsec"),
        isAwaitingFirstHydration(cP.kv, owner.id),
        isAwaitingFirstHydration(rP.kv, owner.id),
      ],
      [secrets.nsec, false, true],
    );
    const sP = storeP();
    sP.items.set("linky.nostr_nsec", "other");
    sP.kvItems.set("linky.u", "kept");
    eq(await AS.adoptAccount(sP.ports, secrets, { restored: true }), {
      _tag: "AlreadySignedIn",
    });
    eq(
      [Object.fromEntries(sP.items), Object.fromEntries(sP.kvItems)],
      [{ "linky.nostr_nsec": "other" }, { "linky.u": "kept" }],
    );
    for (const read of [
      () => Promise.reject(new Error("locked")),
      () => Promise.resolve<SecretRead>({ _tag: "Unavailable", cause: "t" }),
    ]) {
      const u = storeP();
      eq(
        await AS.adoptAccount(
          { ...u.ports, secrets: { ...u.ports.secrets, read } },
          secrets,
          { restored: true },
        ),
        { _tag: "SecretsUnavailable" },
      );
      is(u.items.size + u.kvItems.size, 0);
    }
    const dP = storeP("linky.initialMnemonic");
    const prm = AS.adoptAccount(dP.ports, secrets, { restored: false });
    await expect(prm).rejects.toBeInstanceOf(SecretsNotSaved);
    await expect(prm).rejects.toMatchObject({
      keys: ["linky.initialMnemonic"],
    });
    eq([dP.held(), dP.items.size + dP.kvItems.size], [false, 0]);
    const other = {
      "linky.nostr_slip39_seed": "s",
      "linky.cashu_bip85_mnemonic": "c",
      "linky.initialMnemonic": "a",
      "linky.nostr_nsec": "n",
    };
    const race = storeP(undefined, (m) => {
      if (m.has("linky.nostr_nsec"))
        for (const [x, v] of Object.entries(other)) m.set(x, v);
    });
    await expect(
      AS.adoptAccount(race.ports, secrets, { restored: false }),
    ).rejects.toBeInstanceOf(SecretsNotSaved);
    eq(Object.fromEntries(race.items), other);
    const mk = storeP();
    const marked: boolean[] = [];
    const adoptIdentity = (
      w: Parameters<typeof mk.ports.secrets.adoptIdentity>[0],
    ) => (
      marked.push(isAwaitingFirstHydration(mk.kv, owner.id)),
      mk.ports.secrets.adoptIdentity(w)
    );
    await AS.adoptAccount(
      { ...mk.ports, secrets: { ...mk.ports.secrets, adoptIdentity } },
      secrets,
      { restored: true },
    );
    eq(marked, [true]);
    const ref = storeP();
    await expect(
      AS.adoptAccount(
        { ...ref.ports, kv: { ...ref.kv, setItem: () => {} } },
        secrets,
        { restored: true },
      ),
    ).rejects.toThrow("restore marker");
    is(ref.items.size, 0);
    const st: { cashu: string | null; writes: number } = {
      cashu: null,
      writes: 0,
    };
    const rSeed = (ses: SignedInSession) =>
      resolveLinkshuSeed(ses, {
        readCashuMnemonic: () => Promise.resolve(st.cashu),
        writeCashuMnemonic: (m) =>
          Promise.resolve(void ((st.cashu = m), (st.writes += 1))),
      });
    const C_MN =
      "legal winner thank year wave sausage worth useful legal winner thank yellow";
    const A_MN =
      "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
    const deg = (
      sec: Partial<SessionSecrets>,
      un: ReadonlyArray<keyof SessionSecrets>,
    ): SignedInSession => ({
      ...signedInSession(sec),
      degraded: true,
      cause: "down",
      unreadable: new Set(un),
    });
    eq(
      await rSeed(signedInSession({ cashuMnemonic: C_MN, appMnemonic: A_MN })),
      mnemonicToSeedSync(C_MN),
    );
    eq(
      await rSeed(signedInSession({ cashuMnemonic: null, appMnemonic: A_MN })),
      mnemonicToSeedSync(A_MN),
    );
    is(st.writes, 0);
    st.cashu = "bad";
    expect(
      await rSeed(signedInSession({ cashuMnemonic: "bad", appMnemonic: A_MN })),
    ).not.toEqual(mnemonicToSeedSync(A_MN));
    is(validateMnemonic(st.cashu, wordlist), true);
    st.cashu = null;
    st.writes = 0;
    const gen = await rSeed(
      signedInSession({ cashuMnemonic: null, appMnemonic: null }),
    );
    eq(
      [
        validateMnemonic(st.cashu ?? "", wordlist),
        (st.cashu ?? "").split(" ").length,
        gen,
      ],
      [true, 24, mnemonicToSeedSync(st.cashu!)],
    );
    st.cashu = C_MN;
    st.writes = 0;
    eq(
      [
        await rSeed(
          signedInSession({ cashuMnemonic: null, appMnemonic: null }),
        ),
        st.writes,
      ],
      [mnemonicToSeedSync(C_MN), 0],
    );
    st.cashu = null;
    eq(
      [
        await rSeed(
          deg({ cashuMnemonic: null, appMnemonic: A_MN }, ["cashuMnemonic"]),
        ),
        await rSeed(
          deg({ cashuMnemonic: null, appMnemonic: null }, ["appMnemonic"]),
        ),
        st.writes,
      ],
      [null, null, 0],
    );
    const { isRelayUrl } = makeNostrRelays({
      allowInsecureLocalhostRelays: false,
      pinnedRelays: [],
      searchRelays: [],
    });
    const id1 = makeIdentity();
    const aud = normalizeAudience("https://shop.example/cb") ?? "";
    const bef = Math.floor(Date.now() / 1000);
    const sig = signSiteLogin(
      authTemplate({ audience: aud, nonce: "n".repeat(22) }),
      id1.secretKey,
    );
    eq(
      [verifyEvent(sig), sig.pubkey, isCanonicalAuthTemplate(sig, aud)],
      [true, id1.pubkey, true],
    );
    expect(sig.created_at).toBeGreaterThanOrEqual(bef);
    const site = makeIdentity();
    const asrt = signSiteLogin(
      authTemplate({ audience: "https://shop.example", nonce: "n".repeat(22) }),
      makeIdentity().secretKey,
    );
    const runL = (accepted: boolean, relays: ReadonlyArray<string>) => {
      const pub: {
        relays: ReadonlyArray<L.RelayUrl>;
        event: Parameters<L.NostrTransportService["publish"]>[1];
      }[] = [];
      const tr: L.NostrTransportService = {
        publish: (to, event) =>
          Effect.sync(
            () => (
              pub.push({ relays: to, event }),
              to.map(
                (rl) =>
                  new L.RelayPublishResult({
                    relay: rl,
                    accepted,
                    detail: null,
                  }),
              )
            ),
          ),
        subscribe: () => Effect.succeed("closed"),
        fetch: () => Effect.succeed([]),
      };
      return {
        exit: Effect.runSyncExit(
          deliverSiteLogin({
            assertion: asrt,
            isRelayUrl,
            pubkey: site.pubkey,
            relays,
          }).pipe(Effect.provide(Layer.succeed(L.NostrTransport, tr))),
        ),
        pub,
      };
    };
    const ok = runL(true, ["wss://relay.shop.example"]);
    is(Exit.isSuccess(ok.exit), true);
    const wr = ok.pub[0]!.event;
    eq([ok.pub[0]?.relays, wr.kind], [["wss://relay.shop.example"], 1059]);
    eq(wr.tags, [
      ["p", site.pubkey],
      ["x", expect.stringMatching(/^[0-9a-f]{64}$/)],
      ["expiration", String(wr.created_at + 600)],
    ]);
    mo(
      JSON.parse(
        decrypt(wr.content, getConversationKey(site.secretKey, wr.pubkey)),
      ),
      { id: asrt.id, sig: asrt.sig },
    );
    eq(
      runL(true, ["wss://relay.shop.example", "ws://relay.shop.example"]).pub[0]
        ?.relays,
      ["wss://relay.shop.example"],
    );
    const fl = runL(false, ["wss://relay.shop.example"]).exit;
    is(
      Exit.isFailure(fl) &&
        JSON.stringify(fl).includes("SiteLoginNotDelivered"),
      true,
    );
    const base: PM.PrivateImageMessagePayload = {
      encryptedSha256: "3".repeat(64),
      encryptedSize: 1024,
      encryptionAlgorithm: "aes-gcm",
      fileType: "image/jpeg",
      height: 480,
      key: "1".repeat(64),
      nonce: "2".repeat(24),
      originalSha256: "4".repeat(64),
      storageEncoding: "base64",
      type: "linky.private_image.v1",
      url: "https://blossom.example/blob",
      width: 640,
    };
    eq(
      PM.parsePrivateImageMessage(PM.serializePrivateImageMessage(base)),
      base,
    );
    eq(PM.parsePrivateImageMessage(`\n  ${JSON.stringify(base)}  \n`), base);
    eq(
      [
        PM.parsePrivateImageMessage("hello"),
        PM.parsePrivateImageMessage(`[${JSON.stringify(base)}]`),
      ],
      [null, null],
    );
    const orig = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const [key, nonce] = [
      crypto.getRandomValues(new Uint8Array(32)),
      crypto.getRandomValues(new Uint8Array(12)),
    ];
    const ck = await crypto.subtle.importKey(
      "raw",
      key,
      { name: "AES-GCM" },
      false,
      ["encrypt"],
    );
    const enc = new Uint8Array(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, ck, orig),
    );
    const imP = {
      encryptedSha256: PM.sha256Hex(enc),
      encryptedSize: enc.byteLength,
      fileType: "image/png",
      key: bytesToHex(key),
      nonce: bytesToHex(nonce),
      originalSha256: PM.sha256Hex(orig),
      storageEncoding: "raw" as const,
      url: "https://blossom.example/blob",
    };
    vi.stubGlobal("fetch", async () => new Response(enc));
    is(
      await PM.decryptPrivateImageDataUri(imP),
      `data:image/png;base64,${Buffer.from(orig).toString("base64")}`,
    );
    await expect(
      PM.decryptPrivateImageDataUri({
        ...imP,
        encryptedSha256: "0".repeat(64),
      }),
    ).rejects.toThrow("chat-image-hash-mismatch");
    const stMap = new Map<string, Uint8Array>();
    const tried: [number, number, number][] = [];
    const fMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== "PUT" && stMap.has(url))
        return new Response(stMap.get(url));
      const body = new Uint8Array(await new Response(init?.body).arrayBuffer());
      const sha = PM.sha256Hex(body);
      stMap.set(`https://blossom.test/${sha}`, body);
      return Response.json({ url: `https://blossom.test/${sha}`, sha256: sha });
    });
    vi.stubGlobal("fetch", fMock);
    const jOf = (w: number) =>
      new Uint8Array(w > 1100 ? 3 * 1024 * 1024 : 1000).fill(w % 251);
    const up = makePrivateFileUpload({
      decodeImage: async () => ({
        width: 4000,
        height: 3000,
        toJpeg: async (w, h, q) => (
          tried.push([w, h, q]),
          { size: jOf(w).byteLength, bytes: async () => jOf(w) }
        ),
      }),
      blossom: { url: "https://blossom.test", proxyUrl: () => null },
    });
    const img = await up(
      {
        name: "h.png",
        type: "image/png",
        size: 10,
        arrayBuffer: async () => new ArrayBuffer(10),
      },
      { privateKey: new Uint8Array(32).fill(7) },
    );
    eq(
      [
        tried,
        fMock.mock.calls.map(([u]) => u),
        [img.fileType, img.width, img.fileName],
      ],
      [
        [
          [1280, 960, 0.8],
          [1024, 768, 0.74],
        ],
        ["https://blossom.test/upload"],
        ["image/jpeg", 1024, undefined],
      ],
    );
    eq(
      new Uint8Array(
        await (await PM.decryptPrivateImageMessage(img)).arrayBuffer(),
      ),
      jOf(1024),
    );
    const got = stMap.get(img.url);
    eq(
      [got && PM.sha256Hex(got), got?.includes(251)],
      [img.encryptedSha256, false],
    );
    for (const [inp, want] of [
      ["invoice.html", "invoice.pdf"],
      ["Invoice 2026.PDF", "Invoice 2026.pdf"],
      ["C:\\dir\\a<b>.pdf", "ab.pdf"],
      ["..\u0000", null],
      [`${"x".repeat(200)}.pdf`, `${"x".repeat(116)}.pdf`],
    ] as const)
      is(sanitizeExportFileName(inp, "pdf"), want);
    const hash = bytesToHex(sha256(new TextEncoder().encode("avatar")));
    const prev = "data:image/jpeg;base64,YXZhdGFy";
    const aUrl = `https://blossom.primal.net/${hash}.jpg`;
    const nsec = L.encodeNsec(
      L.NostrSecretKey.make(new Uint8Array(32).fill(1)),
    );
    const pFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ sha256: hash, url: aUrl }), {
        status: 200,
      }),
    );
    vi.stubGlobal("fetch", pFetch);
    const pUp = makeProfilePictureUpload({
      url: "https://blossom.primal.net",
      proxyUrl: () => "/api/blossom-upload",
    });
    is(await pUp(prev, nsec), aUrl);
    const [tgt, req] = pFetch.mock.calls[0]!;
    const hdr = new Headers(req?.headers);
    eq(
      [
        tgt,
        req?.method,
        await new Response(req?.body).text(),
        hdr.get("Content-Type"),
        hdr.get("X-SHA-256"),
      ],
      [
        "https://blossom.primal.net/upload",
        "PUT",
        "avatar",
        "image/jpeg",
        hash,
      ],
    );
    expect(hdr.get("Authorization")).toMatch(/^Nostr /);
    expect(JSON.stringify(log.mock.calls)).not.toContain(nsec);
    expect(JSON.stringify(log.mock.calls)).not.toContain(
      hdr.get("Authorization"),
    );
    for (const bad of [
      { sha256: "0".repeat(64), url: aUrl },
      { sha256: hash, url: "http://example.com/p.jpg" },
    ]) {
      pFetch.mockResolvedValueOnce(
        new Response(JSON.stringify(bad), { status: 200 }),
      );
      await expect(pUp(prev, nsec)).rejects.toThrow();
    }
    pFetch.mockClear();
    await expect(
      pUp("data:image/svg+xml;base64,YXZhdGFy", nsec),
    ).rejects.toThrow("profile-picture-invalid");
    expect(pFetch).not.toHaveBeenCalled();
    eq(
      [
        isDisplayableProfilePictureUrl("data:text/plain;base64,AAAA"),
        isDisplayableProfilePictureUrl("data:image/svg+xml;base64,AAAA"),
      ],
      [false, false],
    );
    for (const v of beaconVectors.vectors)
      is(
        bytesToHex(
          BC.beaconEntry(
            hexToBytes(v.beaconKeyHex),
            v.slot,
            v.nonce,
            BC.BEACON_STATES[v.state],
          ),
        ),
        v.entryHex,
      );
    const ents = [
      BC.beaconEntry(hexToBytes("11".repeat(32)), 7, 3, "buy"),
      BC.beaconEntry(hexToBytes("22".repeat(32)), 7, 3, "nearby"),
    ];
    const pkt = BC.encodeBeaconPacket({ nonce: 3, entries: ents });
    eq(
      [pkt.length, BC.decodeBeaconPacket(pkt)],
      [2 + 3 * ents.length, { nonce: 3, entries: ents }],
    );
    const sec = (n: number) =>
      L.NostrSecretKey.make(new Uint8Array(32).fill(n));
    const [aS, bS] = [sec(1), sec(2)];
    const [aPk, bPk, cPk] = [
      L.derivePubkey(aS),
      L.derivePubkey(bS),
      L.derivePubkey(sec(3)),
    ];
    const KEY =
      "23d5a14bd6b62a595cf4223886a00dec8d619588cd9198d9770b360d597112f3";
    eq(
      [BK.deriveBeaconKeyHex(aS, bPk), BK.deriveBeaconKeyHex(bS, aPk)],
      [KEY, KEY],
    );
    const { kv: bKv } = memoryKv();
    bKv.setItem(
      BK.BEACON_KEYS_STORAGE_KEY,
      JSON.stringify({ owner: cPk, keys: { [bPk]: "0".repeat(64) } }),
    );
    is(BK.beaconKeysFor(bKv, aS, [bPk]).get(bPk), KEY);
    eq(JSON.parse(bKv.getItem(BK.BEACON_KEYS_STORAGE_KEY) ?? "null"), {
      owner: aPk,
      keys: { [bPk]: KEY },
    });
  });
});
