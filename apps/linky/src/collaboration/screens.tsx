import * as LS from "@linky-fit/linkstr";
import * as Atom from "@linky-fit/linkstr-react";
import type { I18nKey, Translate } from "@linky-fit/linky-core/i18n/index";
import { reportAppLog } from "@linky-fit/linky-core/inspector";
import * as LCon from "@linky-fit/linky-core/lib/contacts";
import { getChatAttachmentRejection } from "@linky-fit/linky-core/lib/chat";
import { runWrite } from "@linky-fit/linky-core/lib/misc";
import * as RCol from "@linky-fit/linky-core/react/collaboration";
import * as RC from "@linky-fit/linky-core/react/contacts";
import * as RM from "@linky-fit/linky-core/react/misc";
import {
  useEffectiveProfile,
  useStrangerProfile,
} from "@linky-fit/linky-core/react/profile";
import * as CS from "@linky-fit/linky-core/state/contacts";
import * as Msg from "@linky-fit/linky-core/state/messages";
import * as Sess from "@linky-fit/linky-core/state/session";
import { allowedDisplayCurrenciesAtom } from "@linky-fit/linky-core/state/shell";
import * as U from "@linky-fit/linky-core/utils";
import * as LSync from "@linky-fit/linksync";
import * as UI from "@linky-fit/ui";
import * as React from "react";
import { AppState } from "react-native";
import { BeaconSwitchSection } from "../beacon/BeaconSwitch";
import { useBeaconSupport } from "../beacon/useBeacon";
import { useDecryptedUri } from "../files/attachments";
import { uploadStagedFile, usePickFiles } from "../files/usePickFiles";
import { AppScreen } from "../navigation/AppScreen";
import * as Nav from "../navigation/navigate";
import { releaseStagedFile } from "../platform/files";
import * as H from "../wallet/hooks";
import { UnitCyclePressable } from "../wallet/screens";
const useV = Atom.useAtomValue;
type Staged = Parameters<typeof releaseStagedFile>[0];
type SyncProps = {
  readonly networkEnabled: boolean;
  readonly muteListSettled: boolean;
};
type Detail = {
  author: LS.Pubkey;
  listingId: string;
  copy: LS.SharedListing | null;
};
const EMPTY: ReadonlyArray<LCon.ListingsRecipient> = [];
const R_CASH = { kind: "cash" } as const;
const R_LIST = { kind: "listings" } as const;
const HALF = {
  flex: 1,
  minWidth: 0,
  $compact: { flexGrow: 0, flexShrink: 0, flexBasis: "auto" },
} as const;
const FULL = { width: "100%", height: "100%" } as const;
const BOX = {
  overflow: "hidden",
  alignItems: "center",
  justifyContent: "center",
  backgroundColor: "$neutralSoft",
} as const;
const PKG = <UI.Icon name="Package" color="$colorMuted" />;
const CASH_K = { offer: "Offer", none: "None", want: "Want" } as const;
const CASH_OPTS = (["offer", "none", "want"] as const).map(
  (v) => [v, `cashIntent${CASH_K[v]}`] as const,
);
const SIDE_OPTS = [
  ["offer", "listingSideOffer"],
  ["want", "listingSideWant"],
] as const;
const AUD = {
  network: "Network",
  contacts: "Contacts",
  group: "Group",
} as const;
const AUD_OPTS = LCon.LISTING_AUDIENCE_KINDS.map(
  (k) => [k, `listingAudience${AUD[k]}`] as const,
);
const HOME = [
  ["proxyPayments", "QrCode", "accent", "ContactsPay", "Proxy"],
  ["cash", "Banknote", "warning", "ContactsExchange", "Cash"],
  ["listings", "Package", "info", "Listings", "Listings"],
] as const;
const BTNS: Record<
  string,
  readonly [
    UI.IconName,
    I18nKey,
    string,
    UI.ButtonProps["variant"]?,
    UI.ButtonProps["size"]?,
  ]
> = {
  edit: ["Pencil", "edit", "edit"],
  reply: ["Reply", "listingReply", "reply"],
  contact: ["MessageCircle", "listingContactAuthor", "contact-author"],
  imgAdd: ["ImagePlus", "listingImageAdd", "image-add", "secondary"],
  imgRep: [
    "ImagePlus",
    "listingImageReplace",
    "image-replace",
    "secondary",
    "sm",
  ],
  imgRm: ["Trash2", "listingImageRemove", "image-remove", "ghost", "sm"],
  rm: ["Trash2", "listingRemove", "remove", "ghost"],
};
const TOGGLES = {
  pause: [
    ["Pause", "listingPause", "pause"],
    ["Play", "listingResume", "resume"],
  ],
  pin: [
    ["Pin", "listingPin", "pin"],
    ["PinOff", "listingUnpin", "unpin"],
  ],
  hide: [
    ["EyeOff", "listingHide", "hide"],
    ["Eye", "listingShow", "show"],
  ],
} as const;
const SWIPES = {
  hide: ["EyeOff", "listingSwipeHide", "neutral"],
  show: ["Eye", "listingSwipeShow", "accent"],
  pin: ["Pin", "listingSwipePin", "accent"],
  unpin: ["PinOff", "listingSwipeUnpin", "accent"],
  pause: ["Pause", "listingPause", "neutral"],
  resume: ["Play", "listingResume", "accent"],
} as const;
const getId = <I,>(x: { id: I }) => x.id;
const self = <T,>(x: T) => x;
const elKey = (e: React.ReactElement) => e.key ?? "";
const sharedRef = (s: LS.SharedListing): Nav.ListingRef => ({
  author: s.author,
  listingId: s.listing.id,
});
const isSide = (s: string): s is LS.ListingSide =>
  LCon.LISTING_SIDES.some((v) => v === s);
const sideKey = (s: LS.ListingSide): I18nKey =>
  s === "offer" ? "listingSideOffer" : "listingSideWant";
const log = (
  tag: string,
  summary: string,
  payload: Parameters<typeof reportAppLog>[0]["payload"] = {},
) => reportAppLog({ tag, summary, payload });
const av = (
  name: string,
  pic: string | null | undefined,
  size: UI.AvatarProps["size"],
) => <UI.Avatar name={name} uri={pic ?? undefined} size={size} />;
const SidePill = ({ side }: { side: LS.ListingSide }) =>
  H.pill(
    RM.useTranslation().t(sideKey(side)),
    side === "offer" ? "accent" : "info",
  );
const NotFound = () =>
  H.empty(RM.useTranslation().t("listingNotFound"), { icon: "Package" });
const MutualNote = (
  p: Omit<React.ComponentProps<typeof UI.Text>, "children">,
) =>
  H.muted(RM.useTranslation().t("listingsMutualOnly"), {
    variant: "label",
    fontWeight: "$regular",
    ...p,
  });
function Btn({
  b,
  ...p
}: Omit<UI.ButtonProps, "children"> & { b: keyof typeof BTNS }) {
  const [icon, k, id, variant, size] = BTNS[b]!;
  return (
    <UI.Button
      icon={icon}
      variant={variant}
      size={size}
      testID={`listing-${id}`}
      {...p}
    >
      {RM.useTranslation().t(k)}
    </UI.Button>
  );
}
function Decrypted(p: {
  s: LS.PrivateImage;
  l: string;
  t?: boolean | undefined;
}) {
  const { t } = RM.useTranslation();
  const r = useDecryptedUri(p.s);
  if (r && "uri" in r)
    return (
      <UI.Image
        {...FULL}
        src={r.uri}
        aria-label={p.l}
        {...(p.t ? {} : { role: "img" })}
        objectFit={p.t ? "cover" : "contain"}
      />
    );
  return p.t
    ? PKG
    : r
      ? H.cap(t("chatImageLoadFailed"))
      : H.loading(t("chatImageDecrypting"));
}
function Photo(p: {
  s: LS.PrivateImage | string | null;
  l: string;
  t?: boolean;
}) {
  const ar = p.t
    ? undefined
    : typeof p.s === "object" && p.s?.width && p.s.height
      ? p.s.width / p.s.height
      : 4 / 3;
  const img = !p.s ? (
    PKG
  ) : typeof p.s === "string" ? (
    <UI.Image
      {...FULL}
      src={p.s}
      aria-label={p.l}
      role="img"
      objectFit="contain"
    />
  ) : (
    <Decrypted s={p.s} l={p.l} t={p.t} />
  );
  return H.col(
    p.t
      ? {
          ...BOX,
          width: "$row",
          height: "$row",
          borderRadius: "$sm",
          testID: p.s ? "listing-thumbnail" : "listing-placeholder",
        }
      : {
          ...BOX,
          width: "100%",
          aspectRatio: ar,
          maxHeight: "$device",
          borderRadius: "$card",
          testID: "listing-image",
        },
    img,
  );
}
function Segmented<T extends string>(p: {
  label: I18nKey;
  value: T;
  options: ReadonlyArray<readonly [T, I18nKey]>;
  onChange: (v: T) => void;
}) {
  const { t } = RM.useTranslation();
  return (
    <UI.SegmentedControl
      accessibilityLabel={t(p.label)}
      value={p.value}
      options={p.options.map(([value, k]) => ({ value, label: t(k) }))}
      onValueChange={p.onChange}
    />
  );
}
function Toggle(p: {
  k: keyof typeof TOGGLES;
  on: boolean;
  fn: () => Promise<{ readonly ok: boolean }>;
}) {
  const [icon, k, id] = TOGGLES[p.k][p.on ? 1 : 0];
  const run = H.useSingleFlight(async () => (await p.fn(), await U.sleep(500)));
  return H.btn(RM.useTranslation().t(k), run.run, {
    variant: "ghost",
    icon,
    testID: `listing-${id}`,
  });
}
function SyncRunner(p: SyncProps & { pk: LS.Pubkey }) {
  const recips = RCol.useLoadedListingsRecipients(p.pk);
  const read = RCol.usePeerListingsStore(p.pk);
  RCol.useListingsWatch(p.networkEnabled && recips ? recips : EMPTY);
  RCol.useListingsPublisher(p.pk, recips ?? EMPTY, {
    active: p.networkEnabled && p.muteListSettled && !!recips && read,
    holdUntilRead: true,
    subscribeAppHidden: (fn: () => void) => {
      const s = AppState.addEventListener(
        "change",
        (st) => st !== "active" && fn(),
      );
      return () => s.remove();
    },
  });
  RCol.useHiddenListingsMigration({
    contactRows: RM.useContactRows(),
    contactsRepository: RM.useContactsRepository(),
    hiddenListingsRepository: Atom.useAtomSuspense(
      Sess.hiddenListingsRepositoryAtom,
    ).value,
    hydrated: RM.useAccountHydrated(),
    kv: useV(Sess.platformAtom).kv,
  });
  return null;
}
export function ListingsSync(props: SyncProps) {
  const pk = useV(Sess.currentPubkeyAtom);
  return pk ? <SyncRunner pk={pk} {...props} /> : null;
}
export function SharedListingCard({
  shared: { author, listing: l },
  onOpen,
}: {
  readonly shared: LS.SharedListing;
  readonly onOpen: () => void;
}) {
  const { t } = RM.useTranslation();
  const price = RCol.useListingPriceText()(l);
  const own = author === useV(Sess.currentPubkeyAtom);
  const name =
    RC.useNpubMessageContactInfo()(LS.encodeNpub(author))?.displayName ?? "";
  const hdr = own
    ? t("listingYours")
    : H.sub(t("chatListingOf"), U.firstName(name));
  return (
    <UI.Pressable
      onPress={onOpen}
      alignItems="stretch"
      width="100%"
      aria-label={`${l.title}, ${price}`}
      testID="chat-shared-listing"
    >
      {H.col(
        { flex: 1, gap: "$sm" },
        l.image && <Photo s={l.image} l={l.title} />,
        H.rowB(
          "$sm",
          H.txt(hdr, { eyebrow: true, numberOfLines: 1, flexShrink: 1 }),
          <SidePill side={l.side} />,
        ),
        H.rowC(
          "$sm",
          H.col(
            { flex: 1, gap: "$xs" },
            H.txt(l.title, { bold: true }),
            H.txt(price, { variant: "caption", color: "$colorSubtle" }),
            l.description &&
              H.cap(l.description, {
                numberOfLines: 2,
                testID: "chat-shared-listing-description",
              }),
          ),
          <UI.Icon name="ChevronRight" size="sm" color="$colorMuted" />,
        ),
      )}
    </UI.Pressable>
  );
}
export function CollaborationHome(p: { readonly inPane?: boolean }) {
  return p.inPane ? <PaneHome /> : <HomeBody />;
}
const PaneHome = () => <HomeBody rk={Nav.useCurrentRoute()?.kind} />;
function HomeBody({ rk }: { rk?: string | undefined }) {
  const { t } = RM.useTranslation();
  const { push } = Nav.useNavigate();
  const cash = RCol.useCashContacts();
  const list = RCol.usePeerListings();
  const counts = [
    RC.useProxyPaymentPayerContacts().length,
    cash.offering.length + cash.wanting.length,
    list.offered.length + list.wanted.length,
  ] as const;
  const active = [
    rk === "proxyPayments",
    rk === "cash",
    /^(sharedL|l)isting/.test(rk ?? ""),
  ] as const;
  return H.col(
    "$xl",
    H.txt(t("collaborationBody"), { color: "$colorSubtle" }),
    H.sec(
      { grouped: true },
      ...HOME.map(([kind, icon, iconTone, p, cap], i) => {
        const n = counts[i] ?? 0;
        const slug = cap.toLowerCase();
        const title: I18nKey =
          kind === "proxyPayments" ? "collaborationProxy" : kind;
        const desc = n
          ? H.sub(
              t(
                `collaboration${p}${n === 1 ? "One" : n <= 4 ? "Few" : "Other"}`,
              ),
              `${n}`,
            )
          : t(`collaboration${cap}Hint`);
        return H.lr(t(title), {
          key: kind,
          icon,
          iconTone,
          description: desc,
          active: !!active[i],
          onPress: () => push({ kind }),
          testID: `open-${slug}`,
          tourTarget: `collaboration-${slug}`,
        });
      }),
    ),
  );
}
export function CashScreen() {
  const { t } = RM.useTranslation();
  const { push } = Nav.useNavigate();
  const { cashIntent, setCashIntent } = RCol.useCashIntent();
  const { offering, wanting } = RCol.useCashContacts();
  const beacon = useBeaconSupport();
  const choice = cashIntent ?? "none";
  const groups = [
    [offering, "cashOffering", "cashOfferingEmpty"],
    [wanting, "cashWanting", "cashWantingEmpty"],
  ] as const;
  return (
    <AppScreen route={R_CASH}>
      {H.col(
        { width: "100%", alignSelf: "center", gap: "$xxxl", maxWidth: "$form" },
        H.muted(t("cashLead")),
        H.col(
          "$sm",
          <Segmented
            label="cash"
            value={choice}
            options={CASH_OPTS}
            onChange={(v) => void setCashIntent(v === "none" ? null : v)}
          />,
          H.cap(t(`cashIntent${CASH_K[choice]}Hint`)),
        ),
        !offering.length && !wanting.length
          ? H.empty(t("cashNobodyYet"), { icon: "Banknote" })
          : groups.map(([list, titleKey, emptyKey]) =>
              H.col(
                { key: titleKey, gap: "$sm" },
                H.txt(t(titleKey), { variant: "title", role: "heading" }),
                !list.length
                  ? H.muted(t(emptyKey))
                  : list.map(({ contact: { id }, name, pictureUrl, pubkey }) =>
                      H.lr(name, {
                        key: pubkey,
                        leading: av(name, pictureUrl, "md"),
                        onPress: id
                          ? () => push({ kind: "chat", id })
                          : undefined,
                        testID: "cash-contact",
                      }),
                    ),
              ),
            ),
        beacon ? <BeaconSwitchSection offerOnMount /> : <MutualNote />,
      )}
    </AppScreen>
  );
}
export function ListingsScreen() {
  const { lang, t } = RM.useTranslation();
  const { push } = Nav.useNavigate();
  const { displayCurrency, fiatRates } = RM.useDisplayAmounts();
  const peers = RCol.usePeerListings();
  const records = RM.useListingRecords();
  const { groupCounts } = useV(CS.contactGroupsAtom);
  const ownPk = useV(Sess.currentPubkeyAtom);
  const setHidden = RCol.useSetListingHidden();
  const setPinned = RCol.useSetListingPinned();
  const setPaused = RCol.useSetListingPaused();
  const [open, setOpen] = React.useState({ hidden: false, paused: false });
  const display = { displayCurrency, fiatRates, lang };
  const items: React.ReactElement[] = [];
  const sw = (
    k: keyof typeof SWIPES,
    fn: () => Promise<{ readonly ok: boolean }>,
  ): UI.SwipeAction => {
    const [icon, label, tone] = SWIPES[k];
    return { icon, label: t(label), tone, onTrigger: () => void fn() };
  };
  const head = (key: string, k: I18nKey) =>
    items.push(
      H.txt(t(k), {
        key,
        variant: "title",
        role: "heading",
        paddingTop: "$xl",
      }),
    );
  const fold = (
    k: "hidden" | "paused",
    icon: UI.IconName,
    title: I18nKey,
    count: number,
  ) =>
    items.push(
      H.col(
        { key: `${k}-fold`, paddingTop: "$xl" },
        H.lr(t(title), {
          icon,
          value: count,
          chevron: false,
          trailing: (
            <UI.Icon
              name={open[k] ? "ChevronUp" : "ChevronDown"}
              size="sm"
              color="$colorMuted"
            />
          ),
          expanded: open[k],
          onPress: () => setOpen((o) => ({ ...o, [k]: !o[k] })),
          testID: `${k}-listings`,
        }),
      ),
    );
  const addRow = (
    key: string,
    l: LS.Listing,
    desc: React.ReactNode,
    onPress: () => void,
    tid: string,
    stag: string,
    left?: UI.SwipeAction,
    right?: UI.SwipeAction,
  ) =>
    items.push(
      <UI.SwipeRow
        key={key}
        swipeLeft={left}
        swipeRight={right}
        testID={`${tid}-swipe-${stag}`}
      >
        {H.lr(l.title, {
          leading: <Photo s={l.image ?? null} l={l.title} t />,
          description: desc,
          trailing: H.txt(LCon.formatListingPrice(l, display, t), {
            variant: "label",
            bold: true,
            numberOfLines: 1,
            flexShrink: 1,
            textAlign: "right",
          }),
          onPress,
          testID: tid,
        })}
      </UI.SwipeRow>,
    );
  const addPeers = (
    entries: ReadonlyArray<RCol.PeerListing>,
    place: "pinned" | "listed" | "hidden",
    title?: I18nKey,
  ) => {
    if (!entries.length) return;
    if (title) head(title, title);
    for (const { author, listing: l, seller, via } of entries) {
      const ppl = (seller ? [seller] : via).map((p) => ({
        name: p.name,
        uri: p.pictureUrl ?? undefined,
      }));
      const desc = H.row(
        {
          gap: "$xs",
          alignItems: "center",
          minWidth: 0,
          testID: seller ? "listing-seller" : "listing-via",
        },
        !seller && H.cap(t("listingVia"), { flexShrink: 0 }),
        ppl.length === 1 && ppl[0] ? (
          av(ppl[0].name, ppl[0].uri, "xs")
        ) : (
          <UI.AvatarGroup people={ppl} size="xs" max={4} />
        ),
        H.cap(l.unit, { numberOfLines: 1, flex: 1, minWidth: 0 }),
      );
      addRow(
        `${place}:${author}:${l.id}`,
        l,
        desc,
        () => push({ kind: "listing", id: { author, listingId: l.id } }),
        "peer-listing",
        place,
        place === "hidden"
          ? undefined
          : sw("hide", () => setHidden(author, l.id, true)),
        place === "hidden"
          ? sw("show", () => setHidden(author, l.id, false))
          : sw(place === "pinned" ? "unpin" : "pin", () =>
              setPinned(author, l.id, place !== "pinned"),
            ),
      );
    }
  };
  addPeers(peers.pinned, "pinned", "listingsPinned");
  addPeers(peers.offered, "listed", "listingsOffered");
  addPeers(peers.wanted, "listed", "listingsWanted");
  if (peers.hidden.length) {
    fold("hidden", "EyeOff", "listingsHidden", peers.hidden.length);
    if (open.hidden) addPeers(peers.hidden, "hidden");
  }
  const active: Array<[LSync.ListingRecord, LS.Listing]> = [];
  const paused: Array<[LSync.ListingRecord, LS.Listing]> = [];
  for (const r of [...records].sort(
    (a, b) => a.createdAtSec - b.createdAtSec,
  )) {
    const l = LCon.listingOfRecord(r);
    if (l) (r.pausedAtSec !== null ? paused : active).push([r, l]);
  }
  const addOwn = (rows: typeof active) => {
    for (const [r, l] of rows) {
      const p = r.pausedAtSec !== null;
      addRow(
        r.id,
        l,
        `${t(sideKey(l.side))} · ${LCon.listingAudienceLabel(LCon.listingAudienceOfRecord(r), t, groupCounts)}`,
        () =>
          push(
            ownPk
              ? { kind: "listing", id: { author: ownPk, listingId: r.id } }
              : { kind: "listingEdit", id: r.id },
          ),
        "own-listing",
        p ? "paused" : "active",
        p ? undefined : sw("pause", () => setPaused(r.id, true)),
        p ? sw("resume", () => setPaused(r.id, false)) : undefined,
      );
    }
  };
  if (active.length) {
    head("mine", "listingsMine");
    addOwn(active);
  }
  if (paused.length) {
    fold("paused", "Pause", "listingsPaused", paused.length);
    if (open.paused) addOwn(paused);
  }
  return (
    <AppScreen route={R_LIST} fill>
      {H.col(
        { flex: 1, gap: "$none", position: "relative" },
        <UI.VirtualList
          testID="listings-list"
          data={items}
          keyOf={elKey}
          renderItem={self}
          header={
            items.length
              ? H.muted(t("listingsLead"), { paddingTop: "$sm" })
              : undefined
          }
          footer={items.length ? <MutualNote paddingTop="$xl" /> : undefined}
          empty={H.empty(t("listingsEmpty"), {
            icon: "Package",
            description: t("listingsMutualOnly"),
          })}
          bottomInset={UI.floatingActionButtonClearance}
        />,
        <UI.FloatingActionButton
          icon="Plus"
          label={t("listingAddNew")}
          onPress={() => push({ kind: "listingNew" })}
          testID="listing-add"
          tourTarget="listing-add"
        />,
      )}
    </AppScreen>
  );
}
const meta = (icon: UI.IconName, text: string, id: string) =>
  H.row(
    { gap: "$xs", alignItems: "center", testID: `listing-${id}` },
    <UI.Icon name={icon} size="sm" color="$colorMuted" />,
    H.cap(text),
  );
function ListingDetail({ author, listingId, copy }: Detail) {
  const { lang, t } = RM.useTranslation();
  const { push } = Nav.useNavigate();
  const { displayCurrency, fiatRates } = RM.useDisplayAmounts();
  const ownPk = useV(Sess.currentPubkeyAtom);
  const ownProfile = useEffectiveProfile();
  const records = useV(CS.listingRecordsAtom);
  const peers = RCol.useAllPeerListings();
  const isOwn = author === ownPk;
  const ownRec = isOwn ? records?.find((x) => x.id === listingId) : undefined;
  const ownL = ownRec ? LCon.listingOfRecord(ownRec) : null;
  const peer = isOwn
    ? undefined
    : peers.find((x) => x.author === author && x.listing.id === listingId);
  const live = isOwn ? ownL : (peer?.listing ?? null);
  const own =
    ownRec && ownL
      ? {
          id: ownRec.id,
          paused: ownRec.pausedAtSec !== null,
          aud: LCon.listingAudienceOfRecord(ownRec),
        }
      : null;
  const via = copy ? [] : (peer?.via ?? []);
  const shared =
    copy ?? (live && new LS.SharedListing({ author, listing: live }));
  const npub = LS.encodeNpub(author);
  const byNpub = new Map<string, LSync.ContactId>();
  for (const c of RC.useContacts()) {
    const n = U.normalizeNpubIdentifier(c.npub ?? "");
    const id = LSync.ContactId.fromUnknown(c.id);
    if (n && id.ok && !U.isDeletedContact(c)) byNpub.set(n, id.value);
  }
  const cid = byNpub.get(npub) ?? null;
  const info = RC.useNpubMessageContactInfo()(npub);
  const blocked = useV(CS.blockListAtom).includes(author);
  const unkId = blocked ? null : LCon.buildUnknownContactId(author);
  const setPinned = RCol.useSetListingPinned();
  const setPaused = RCol.useSetListingPaused();
  const setHidden = RCol.useSetListingHidden();
  const k = LSync.listingKey(author, listingId);
  const pinned = RCol.usePinnedListingKeys().has(k);
  const hidden = RCol.useHiddenListingKeys().has(k);
  const stranger = useStrangerProfile(npub, !isOwn && !cid && !blocked);
  const { groupCounts } = useV(CS.contactGroupsAtom);
  const setUnkNames = Atom.useAtomSet(CS.unknownNamesAtom);
  const attach = RCol.useAttachListingToChat((id) => {
    if (id === unkId)
      setUnkNames((m) =>
        npub in m ? m : { ...m, [npub]: stranger?.name ?? null },
      );
    push({ kind: "chat", id });
  });
  if (!shared) return <NotFound />;
  const { listing: l } = shared;
  const aName = isOwn
    ? (ownProfile.effectiveProfileName ?? "")
    : (stranger?.name ?? info?.displayName ?? "");
  const aPic = isOwn
    ? ownProfile.effectiveProfilePicture
    : (stranger?.pictureUrl ?? info?.pictureUrl);
  const aBox = {
    flexDirection: "column",
    alignItems: "center",
    gap: "$xxs",
    width: "$row",
    flexShrink: 0,
    testID: "listing-author",
  } as const;
  const aBody = (
    <>
      {av(aName, aPic, "md")}
      {H.txt(isOwn ? t("nearbyYou") : U.firstName(aName), {
        variant: "caption",
        color: "$colorSubtle",
        numberOfLines: 1,
        textAlign: "center",
        alignSelf: "stretch",
      })}
    </>
  );
  const price = LCon.formatListingPrice(
    l,
    { displayCurrency, fiatRates, lang },
    t,
  );
  return H.col(
    {
      width: "100%",
      alignSelf: "center",
      gap: "$lg",
      maxWidth: "$contentWidth",
    },
    l.image && <Photo s={l.image} l={l.title} />,
    H.col(
      { gap: "$sm", alignItems: "flex-start" },
      <SidePill side={l.side} />,
      H.row(
        { gap: "$md", alignItems: "flex-start", alignSelf: "stretch" },
        H.txt(l.title, { variant: "heading", role: "heading", flex: 1 }),
        cid && !isOwn ? (
          <UI.Pressable
            onPress={() => push({ kind: "contact", id: cid })}
            aria-label={aName}
            {...aBox}
          >
            {aBody}
          </UI.Pressable>
        ) : (
          H.col(aBox, aBody)
        ),
      ),
      <UnitCyclePressable cycles={LCon.listingPriceFollowsDisplayUnit(l)}>
        {H.row(
          { gap: "$sm", alignItems: "baseline", flexWrap: "wrap" },
          H.txt(price, {
            variant: "title",
            bold: true,
            testID: "listing-price",
          }),
          H.muted(l.unit),
        )}
      </UnitCyclePressable>,
      isOwn &&
        own &&
        meta(
          "Eye",
          LCon.listingAudienceLabel(own.aud, t, groupCounts),
          "audience",
        ),
      own?.paused && meta("Pause", t("listingPausedHint"), "paused"),
    ),
    l.description &&
      H.txt(l.description, {
        userSelect: "text",
        testID: "listing-description",
      }),
    H.col(
      "$sm",
      isOwn ? (
        live && own && (
          <>
            <Btn
              b="edit"
              onPress={() => push({ kind: "listingEdit", id: own.id })}
            />
            <Toggle
              k="pause"
              on={own.paused}
              fn={() => setPaused(own.id, !own.paused)}
            />
          </>
        )
      ) : (
        <>
          {cid && !blocked ? (
            <Btn b="reply" onPress={() => attach(cid, shared)} />
          ) : unkId ? (
            <Btn b="contact" onPress={() => attach(unkId, shared)} />
          ) : null}
          {!hidden && (
            <Toggle
              k="pin"
              on={pinned}
              fn={() => setPinned(author, listingId, !pinned)}
            />
          )}
          <Toggle
            k="hide"
            on={hidden}
            fn={() => setHidden(author, listingId, !hidden)}
          />
          {!cid &&
            via.length > 0 &&
            H.col(
              { gap: "$xs", paddingTop: "$sm", testID: "listing-via-contacts" },
              H.cap(t("listingViaLead")),
              ...via.map(({ pubkey, name, pictureUrl }) => {
                const id = byNpub.get(LS.encodeNpub(pubkey));
                return id
                  ? H.lr(name, {
                      key: pubkey,
                      leading: av(name, pictureUrl, "sm"),
                      trailing: (
                        <UI.Icon name="Reply" size="sm" color="$colorMuted" />
                      ),
                      chevron: false,
                      onPress: () => attach(id, shared),
                      testID: "listing-ask-via",
                    })
                  : null;
              }),
            )}
        </>
      ),
    ),
  );
}
const detailScreen = (
  route: Nav.Route | null,
  loading: boolean,
  detail: Detail | null,
  t: Translate,
) =>
  !route ? (
    H.redirectUp(null, R_LIST)
  ) : (
    <AppScreen route={route}>
      {loading ? (
        H.loading(t("loading"))
      ) : detail ? (
        <ListingDetail {...detail} />
      ) : (
        <NotFound />
      )}
    </AppScreen>
  );
export function ListingScreen() {
  const { t } = RM.useTranslation();
  const route = Nav.useRoute("listing");
  const own = useV(Sess.currentPubkeyAtom);
  const recs = useV(CS.listingRecordsAtom);
  const read = useV(CS.peerListingsStoredReadAtom);
  const peers = RCol.useAllPeerListings();
  const refs = React.useMemo<ReadonlyArray<Nav.ListingRef> | null>(
    () =>
      !recs || !read
        ? null
        : [
            ...(own ? recs.map((r) => ({ author: own, listingId: r.id })) : []),
            ...peers.map((e) => ({
              author: e.author,
              listingId: e.listing.id,
            })),
          ],
    [own, peers, read, recs],
  );
  const item = Nav.useRouteItem("listing", "id", refs, self);
  return detailScreen(
    route,
    item._tag === "Loading",
    item._tag === "Found" ? { ...item.value, copy: null } : null,
    t,
  );
}
export function SharedListingScreen() {
  const { t } = RM.useTranslation();
  const route = Nav.useRoute("sharedListing");
  const loaded = useV(Msg.messageRowsAtom) !== null;
  const msgs = useV(Msg.localMessagesAtom);
  const sMsgs = React.useMemo(
    () =>
      loaded
        ? msgs.flatMap((m) => {
            const id = LSync.MessageId.fromUnknown(m.id);
            const p = LS.parseSharedListingMessage(m.content);
            return id.ok && p ? [{ id: id.value, shared: p.shared }] : [];
          })
        : null,
    [loaded, msgs],
  );
  const msg = Nav.useRouteItem("sharedListing", "messageId", sMsgs, getId);
  const shared = msg._tag === "Found" ? msg.value.shared : null;
  const list = React.useMemo(
    () => (msg._tag === "Loading" ? null : shared ? [shared] : []),
    [msg._tag, shared],
  );
  const item = Nav.useRouteItem("sharedListing", "id", list, sharedRef);
  return detailScreen(
    route,
    item._tag === "Loading",
    item._tag === "Found"
      ? {
          author: item.value.author,
          listingId: item.value.listing.id,
          copy: item.value,
        }
      : null,
    t,
  );
}
const initForm = (
  ex: LSync.ListingRecord | null,
  cur: Parameters<typeof LCon.defaultListingUnit>[0],
  units: ReadonlyArray<string>,
) => {
  const p = ex ? LCon.listingPriceInput(ex.amount, ex.currency, units) : null;
  const l = ex && LCon.listingOfRecord(ex);
  const a = ex ? LCon.listingAudienceOfRecord(ex) : null;
  const side: LS.ListingSide = ex && isSide(ex.side) ? ex.side : "offer";
  const aud: LCon.ListingAudience["kind"] = a?.kind ?? "contacts";
  return {
    side,
    aud,
    group: a?.kind === "group" ? a.group : null,
    audDirty: false,
    title: ex?.title ?? "",
    desc: ex?.description ?? "",
    unit: ex?.unit ?? "",
    amount:
      !p || (l && LS.listingPriceKind(l) === "by-agreement") ? "" : p.amount,
    cur: p ? p.unit : LCon.defaultListingUnit(cur, units),
    keepImg: true,
  };
};
type Form = ReturnType<typeof initForm>;
const useLeaveOnce = () => {
  const { replace } = Nav.useNavigate();
  const left = React.useRef(false);
  const leave = React.useCallback(
    (to: Nav.Destination) =>
      left.current ? false : ((left.current = true), replace(to), true),
    [replace],
  );
  return { left, leave };
};
function ListingForm({
  ex,
  exit: { left, leave },
  onRemoving,
}: {
  ex: LSync.ListingRecord | null;
  exit: ReturnType<typeof useLeaveOnce>;
  onRemoving?: (v: boolean) => void;
}) {
  const sideRef = UI.useTourTarget("listing-side");
  const audRef = UI.useTourTarget("listing-audience");
  const { lang, t } = RM.useTranslation();
  const { displayCurrency } = RM.useDisplayAmounts();
  const units = LCon.listingPriceUnits(useV(allowedDisplayCurrenciesAtom));
  const repo = RM.useListingsRepository();
  const ownPk = useV(Sess.currentPubkeyAtom);
  const nsec = useV(Sess.currentNsecAtom);
  const { groupNames, groupCounts } = useV(CS.contactGroupsAtom);
  const [f, setF] = React.useState(() => initForm(ex, displayCurrency, units));
  const patch = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  const storedImg = ex ? (LCon.listingOfRecord(ex)?.image ?? null) : null;
  const img = f.keepImg ? storedImg : null;
  const [picked, setPicked] = React.useState<Staged | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [attempted, setAttempted] = React.useState(false);
  const ref = React.useRef<Staged | null>(null);
  const setFile = (n: Staged | null) => {
    if (ref.current && ref.current !== n) releaseStagedFile(ref.current);
    setPicked((ref.current = n));
  };
  React.useEffect(
    () => () => void (ref.current && releaseStagedFile(ref.current)),
    [],
  );
  const group = f.group ?? groupNames[0] ?? null;
  const gOpts = (
    f.group && !groupNames.includes(f.group)
      ? [...groupNames, f.group]
      : groupNames
  ).map((v) => ({
    value: v,
    label: LCon.contactGroupLabel(v, groupCounts),
  }));
  const cOpts = units.includes(f.cur) ? units : [...units, f.cur];
  const cLbl = LCon.listingCurrencyLabel(f.cur, lang);
  const nextCur = () => {
    const n = cOpts[(cOpts.indexOf(f.cur) + 1) % cOpts.length];
    if (n)
      patch({ cur: n, amount: LCon.filterListingAmountInput(f.amount, n) });
  };
  const byAgr = !f.amount.trim();
  const norm = byAgr ? "0" : LCon.normalizeListingAmount(f.amount, f.cur);
  const noGrp = f.aud === "group" && !group;
  const err = (bad: boolean, k: I18nKey) =>
    attempted && bad ? t(k) : undefined;
  const canSave = !!(
    f.title.trim() &&
    f.unit.trim() &&
    norm !== null &&
    !noGrp
  );
  const aud: LCon.ListingAudience =
    f.aud === "group" ? { kind: "group", group: group ?? "" } : { kind: f.aud };
  const photo = usePickFiles(
    { title: t("listingImageAdd"), multiple: false, accept: "images" },
    ([file]) => {
      if (!file) return;
      const rej = file.type.startsWith("image/")
        ? getChatAttachmentRejection(file)
        : "chatAttachmentUnsupported";
      setError(rej ? t(rej) : null);
      if (rej) releaseStagedFile(file);
      else setFile(file);
    },
  );
  const save = H.useSingleFlight(async () => {
    if (left.current || !canSave || norm === null) return;
    setError(null);
    let imgVal: string | null | undefined =
      storedImg && !f.keepImg ? null : undefined;
    if (picked) {
      setUploading(true);
      try {
        const sk = nsec ? LS.identityFromNsec(nsec)?.secretKey : undefined;
        if (!sk) throw new Error("listing-image-no-identity");
        const up = await uploadStagedFile(picked, { privateKey: sk });
        log("listings.imageUploaded", "Listing photo uploaded", {
          fileType: up.fileType,
          encryptedSize: up.encryptedSize,
          width: up.width,
          height: up.height,
        });
        imgVal = LCon.encodeListingImage(up);
      } catch (e) {
        log(
          "listings.imageUploadFailed",
          "Listing photo could not be uploaded",
          { error: U.getUnknownErrorMessage(e, "unknown") },
        );
        return setError(t("listingImageUploadFailed"));
      } finally {
        setUploading(false);
      }
    }
    const desc = f.desc.trim() || null;
    const audCol = LCon.listingAudienceColumn(aud);
    const cols = {
      side: f.side,
      title: f.title.trim(),
      amount: norm,
      currency: LCon.listingWireCurrency(f.cur),
      unit: f.unit.trim(),
      ...(imgVal === undefined ? {} : { image: imgVal }),
    };
    const out = await runWrite(
      ex
        ? repo.update(ex.id, {
            ...cols,
            description: desc,
            priceByAgreement: byAgr ? true : null,
            ...(f.audDirty ? { audience: audCol } : {}),
          })
        : repo.insert({
            id: LSync.createId<"Listing">(),
            createdAtSec: U.nowSeconds(),
            ...cols,
            ...(desc ? { description: desc } : {}),
            ...(byAgr ? { priceByAgreement: true } : {}),
            ...(audCol ? { audience: audCol } : {}),
          }),
    );
    if (!out.ok) return setError(out.error);
    if (ref.current) releaseStagedFile(ref.current);
    ref.current = null;
    log(
      ex ? "listings.edited" : "listings.added",
      `Listing ${ex ? "edited" : "added"}: ${f.side}`,
      {
        side: f.side,
        currency: f.cur,
        hasImage: !!(picked || img),
        audience: aud.kind,
      },
    );
    leave(
      ex && ownPk
        ? { kind: "listing", id: { author: ownPk, listingId: ex.id } }
        : R_LIST,
    );
  });
  const remove = H.useSingleFlight(async () => {
    if (left.current || !ex) return;
    onRemoving?.(true);
    const out = await runWrite(repo.remove(ex.id));
    if (!out.ok) return (onRemoving?.(false), setError(out.error));
    log("listings.removed", "Listing removed");
    leave(R_LIST);
  });
  const busy = save.busy || remove.busy;
  const preview = picked?.previewUri ?? img;
  const txt = (
    k: "title" | "desc" | "unit",
    lbl: "listingTitle" | "listingDescription" | "listingUnit",
    max: number,
    extra?: Partial<UI.TextFieldProps>,
  ) =>
    H.field(t(lbl), f[k], (v) => patch({ [k]: v }), {
      placeholder: t(`${lbl}Placeholder`),
      maxLength: max,
      testID: `listing-${k === "desc" ? "description" : k}`,
      ...extra,
    });
  return H.col(
    { width: "100%", alignSelf: "center", gap: "$lg", maxWidth: "$form" },
    <UI.Stack ref={sideRef}>
      <Segmented
        label="listingSide"
        value={f.side}
        options={SIDE_OPTS}
        onChange={(side) => patch({ side })}
      />
    </UI.Stack>,
    txt("title", "listingTitle", 120, {
      error: err(!f.title.trim(), "listingTitleMissing"),
    }),
    txt("desc", "listingDescription", LS.LISTING_DESCRIPTION_MAX_LENGTH, {
      multiline: true,
    }),
    H.row(
      {
        gap: "$sm",
        alignItems: "flex-start",
        $compact: { flexDirection: "column", alignItems: "stretch" },
      },
      H.col(
        HALF,
        H.field(
          t("listingPrice"),
          f.amount,
          (v) => patch({ amount: LCon.filterListingAmountInput(v, f.cur) }),
          {
            placeholder: t("listingPriceByAgreement"),
            inputMode:
              LCon.listingFractionDigits(f.cur) > 0 ? "decimal" : "numeric",
            error: err(norm === null, "listingPriceInvalid"),
            trailing: H.gbtn(cLbl, nextCur, {
              disabled: cOpts.length < 2,
              tooltip: t("listingCurrency"),
              "aria-label": `${t("listingCurrency")}: ${cLbl}`,
              testID: "listing-currency",
            }),
            testID: "listing-amount",
          },
        ),
      ),
      H.col(
        HALF,
        txt("unit", "listingUnit", 40, {
          error: err(!f.unit.trim(), "listingUnitMissing"),
        }),
      ),
    ),
    <UI.Stack gap="$sm" ref={audRef}>
      {H.txt(t("listingAudience"), { variant: "label" })}
      <Segmented
        label="listingAudience"
        value={f.aud}
        options={AUD_OPTS}
        onChange={(aud) => patch({ aud, audDirty: true })}
      />
      {f.aud === "group" && group && (
        <UI.SelectField
          label={t("listingAudienceGroupPick")}
          value={group}
          options={gOpts}
          onValueChange={(g) => patch({ group: g, audDirty: true })}
        />
      )}
      {H.cap(
        t(
          noGrp
            ? "listingAudienceNoGroups"
            : `listingAudience${AUD[f.aud]}Hint`,
        ),
        {
          color: noGrp ? "$dangerText" : "$colorMuted",
          testID: "listing-audience-hint",
        },
      )}
    </UI.Stack>,
    photo.sheet,
    picked || img ? (
      H.col(
        "$sm",
        preview && <Photo s={preview} l={t("listingImage")} />,
        H.row(
          "$sm",
          <Btn b="imgRep" disabled={busy} onPress={photo.pick} />,
          <Btn
            b="imgRm"
            disabled={busy}
            onPress={() => (setFile(null), patch({ keepImg: false }))}
          />,
        ),
      )
    ) : (
      <Btn b="imgAdd" disabled={busy} onPress={photo.pick} />
    ),
    error && H.cap(error, { color: "$dangerText" }),
    H.btn(
      t(
        uploading ? "listingImageUploading" : ex ? "listingSave" : "listingAdd",
      ),
      save.run,
      {
        icon: "Check",
        disabled: !canSave || busy,
        loading: save.busy,
        onDisabledPress: () => setAttempted(true),
        testID: "listing-save",
      },
    ),
    ex && (
      <Btn
        b="rm"
        disabled={busy}
        loading={remove.busy}
        onPress={() => void remove.run()}
      />
    ),
  );
}
export function ListingNewScreen() {
  const route = Nav.useRoute("listingNew");
  const exit = useLeaveOnce();
  return route ? (
    <AppScreen route={route}>
      <ListingForm ex={null} exit={exit} />
    </AppScreen>
  ) : null;
}
export function ListingEditScreen() {
  const { t } = RM.useTranslation();
  const route = Nav.useRoute("listingEdit");
  const rec = Nav.useRouteItem(
    "listingEdit",
    "id",
    useV(CS.listingRecordsAtom),
    getId,
  );
  const exit = useLeaveOnce();
  const { leave } = exit;
  const setStatus = RM.useSetStatus();
  const [shown, setShown] = React.useState(false);
  const [removing, setRemoving] = React.useState(false);
  if (rec._tag === "Found" && !shown) setShown(true);
  const gone = rec._tag === "NotFound" && shown && !removing;
  React.useEffect(
    () => void (gone && leave(R_LIST) && setStatus(t("listingNotFound"))),
    [gone, leave, setStatus, t],
  );
  if (rec._tag === "NotFound" && shown) return null;
  return H.itemScreen(
    route,
    R_LIST,
    rec._tag === "NotFound",
    rec._tag === "Found" ? (
      <ListingForm
        key={rec.value.id}
        ex={rec.value}
        exit={exit}
        onRemoving={setRemoving}
      />
    ) : null,
    t("loading"),
  );
}
