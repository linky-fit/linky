import * as LS from "@linky-fit/linkstr";
import * as Atom from "@linky-fit/linkstr-react";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { buildUnknownContactId } from "@linky-fit/linky-core/lib/contactIdentity";
import * as A from "@linky-fit/linky-core/lib/listingAudience";
import * as L from "@linky-fit/linky-core/lib/listings";
import { getChatAttachmentRejection } from "@linky-fit/linky-core/lib/privateImageUpload";
import { runWrite } from "@linky-fit/linky-core/lib/storeWrite";
import * as Sync from "@linky-fit/linky-core/react/collaboration/listingsSync";
import { useCashIntent } from "@linky-fit/linky-core/react/collaboration/useCashIntent";
import * as Collab from "@linky-fit/linky-core/react/collaboration/useCollaboration";
import { useHiddenListingsMigration } from "@linky-fit/linky-core/react/collaboration/useHiddenListingsMigration";
import * as Marks from "@linky-fit/linky-core/react/collaboration/useListingMarks";
import { useAttachListingToChat } from "@linky-fit/linky-core/react/collaboration/useSharedListing";
import * as DC from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useStrangerProfile } from "@linky-fit/linky-core/react/profile/useStrangerProfile";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import * as Linksync from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import { unknownNamesAtom } from "@linky-fit/linky-core/state/contacts/chatContacts";
import * as LR from "@linky-fit/linky-core/state/contacts/listingRows";
import { contactGroupsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import * as Msg from "@linky-fit/linky-core/state/messages/readModel";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import * as Sess from "@linky-fit/linky-core/state/session/session";
import { hiddenListingsRepositoryAtom } from "@linky-fit/linky-core/state/session/store";
import { allowedDisplayCurrenciesAtom } from "@linky-fit/linky-core/state/shell/displayPrefs";
import { isDeletedContact } from "@linky-fit/linky-core/utils/contactName";
import { firstName } from "@linky-fit/linky-core/utils/formatting";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { nowSeconds, sleep } from "@linky-fit/linky-core/utils/time";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import * as LSync from "@linky-fit/linksync";
import * as UI from "@linky-fit/ui";
import { Redirect } from "expo-router";
import * as React from "react";
import { BeaconSwitchSection } from "../beacon/BeaconSwitch";
import { useBeaconSupport } from "../beacon/useBeacon";
import { uploadStagedFile } from "../files/privateFileUpload";
import { useDecryptedUri } from "../files/useDecryptedUri";
import { usePickFiles } from "../files/usePickFiles";
import { AppScreen } from "../navigation/AppScreen";
import * as Nav from "../navigation/navigate";
import * as R from "../navigation/routes";
import { subscribeAppHidden } from "../platform/appHidden";
import { releaseStagedFile } from "../platform/pickedFiles";
import { UnitCyclePressable } from "../wallet/DisplayAmount";
import { useSingleFlight } from "../wallet/useSingleFlight";

const { Button, Icon, ListRow, Row, Stack, Text } = UI;
const { useAtomValue: useV } = Atom;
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

const EMPTY: ReadonlyArray<A.ListingsRecipient> = [];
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
const PKG = <Icon name="Package" color="$colorMuted" />;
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
const AUD_OPTS = A.LISTING_AUDIENCE_KINDS.map(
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
const sharedRef = (s: LS.SharedListing): R.ListingRef => ({
  author: s.author,
  listingId: s.listing.id,
});
const isSide = (s: string): s is LS.ListingSide =>
  L.LISTING_SIDES.some((v) => v === s);
const sideKey = (s: LS.ListingSide): I18nKey =>
  s === "offer" ? "listingSideOffer" : "listingSideWant";
const log = (
  tag: string,
  summary: string,
  payload: Parameters<typeof reportAppLog>[0]["payload"] = {},
) => reportAppLog({ tag, summary, payload });

const Cap = (p: React.ComponentProps<typeof Text>) => (
  <Text variant="caption" color="$colorMuted" {...p} />
);
const Col = (p: React.ComponentProps<typeof Stack>) => (
  <Stack width="100%" alignSelf="center" {...p} />
);
const Av = (p: {
  name: string;
  pic?: string | null | undefined;
  size: UI.AvatarProps["size"];
}) => <UI.Avatar name={p.name} uri={p.pic ?? undefined} size={p.size} />;
const SidePill = ({ side }: { side: LS.ListingSide }) => (
  <UI.Pill
    size="sm"
    tone={side === "offer" ? "accent" : "info"}
    label={useTranslation().t(sideKey(side))}
  />
);
const NotFound = () => (
  <UI.EmptyState icon="Package" title={useTranslation().t("listingNotFound")} />
);
const MutualNote = (p: React.ComponentProps<typeof Text>) => (
  <Text variant="label" fontWeight="$regular" color="$colorMuted" {...p}>
    {useTranslation().t("listingsMutualOnly")}
  </Text>
);

function Btn({
  b,
  ...p
}: Omit<UI.ButtonProps, "children"> & { b: keyof typeof BTNS }) {
  const [icon, k, id, variant, size] = BTNS[b]!;
  return (
    <Button
      icon={icon}
      variant={variant}
      size={size}
      testID={`listing-${id}`}
      {...p}
    >
      {useTranslation().t(k)}
    </Button>
  );
}
function Decrypted(p: {
  s: LS.PrivateImage;
  l: string;
  t?: boolean | undefined;
}) {
  const { t } = useTranslation();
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
  return p.t ? (
    PKG
  ) : r ? (
    <Cap>{t("chatImageLoadFailed")}</Cap>
  ) : (
    <UI.LoadingState label={t("chatImageDecrypting")} />
  );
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
  return p.t ? (
    <Stack
      {...BOX}
      width="$row"
      height="$row"
      borderRadius="$sm"
      testID={p.s ? "listing-thumbnail" : "listing-placeholder"}
    >
      {img}
    </Stack>
  ) : (
    <Stack
      {...BOX}
      width="100%"
      aspectRatio={ar}
      maxHeight="$device"
      borderRadius="$card"
      testID="listing-image"
    >
      {img}
    </Stack>
  );
}
function Segmented<T extends string>(p: {
  label: I18nKey;
  value: T;
  options: ReadonlyArray<readonly [T, I18nKey]>;
  onChange: (v: T) => void;
}) {
  const { t } = useTranslation();
  const opts = p.options.map(([value, k]) => ({ value, label: t(k) }));
  return (
    <UI.SegmentedControl
      accessibilityLabel={t(p.label)}
      value={p.value}
      options={opts}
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
  const run = useSingleFlight(async () => {
    await p.fn();
    await sleep(500);
  });
  return (
    <Button
      variant="ghost"
      icon={icon}
      testID={`listing-${id}`}
      onPress={() => void run.run()}
    >
      {useTranslation().t(k)}
    </Button>
  );
}

// --- ListingsSync ---
function SyncRunner(p: SyncProps & { pk: LS.Pubkey }) {
  const recips = Sync.useLoadedListingsRecipients(p.pk);
  const read = Sync.usePeerListingsStore(p.pk);
  Sync.useListingsWatch(p.networkEnabled && recips ? recips : EMPTY);
  Sync.useListingsPublisher(p.pk, recips ?? EMPTY, {
    active: p.networkEnabled && p.muteListSettled && !!recips && read,
    holdUntilRead: true,
    subscribeAppHidden,
  });
  useHiddenListingsMigration({
    contactRows: Linksync.useContactRows(),
    contactsRepository: Linksync.useContactsRepository(),
    hiddenListingsRepository: Atom.useAtomSuspense(hiddenListingsRepositoryAtom)
      .value,
    hydrated: Linksync.useAccountHydrated(),
    kv: useV(platformAtom).kv,
  });
  return null;
}
export function ListingsSync(props: SyncProps) {
  const pk = useV(Sess.currentPubkeyAtom);
  return pk ? <SyncRunner pk={pk} {...props} /> : null;
}

// --- SharedListingCard ---
export function SharedListingCard({
  shared: { author, listing: l },
  onOpen,
}: {
  readonly shared: LS.SharedListing;
  readonly onOpen: () => void;
}) {
  const { t } = useTranslation();
  const price = Collab.useListingPriceText()(l);
  const own = author === useV(Sess.currentPubkeyAtom);
  const name =
    DC.useNpubMessageContactInfo()(LS.encodeNpub(author))?.displayName ?? "";
  const hdr = own
    ? t("listingYours")
    : t("chatListingOf").replace("{name}", firstName(name));
  return (
    <UI.Pressable
      onPress={onOpen}
      alignItems="stretch"
      width="100%"
      aria-label={`${l.title}, ${price}`}
      testID="chat-shared-listing"
    >
      <Stack flex={1} gap="$sm">
        {l.image && <Photo s={l.image} l={l.title} />}
        <Row justifyContent="space-between" alignItems="center" gap="$sm">
          <Text eyebrow numberOfLines={1} flexShrink={1}>
            {hdr}
          </Text>
          <SidePill side={l.side} />
        </Row>
        <Row alignItems="center" gap="$sm">
          <Stack flex={1} gap="$xs">
            <Text bold>{l.title}</Text>
            <Text variant="caption" color="$colorSubtle">
              {price}
            </Text>
            {l.description && (
              <Cap numberOfLines={2} testID="chat-shared-listing-description">
                {l.description}
              </Cap>
            )}
          </Stack>
          <Icon name="ChevronRight" size="sm" color="$colorMuted" />
        </Row>
      </Stack>
    </UI.Pressable>
  );
}

// --- CollaborationHome ---
export function CollaborationHome(p: { readonly inPane?: boolean }) {
  return p.inPane ? <PaneHome /> : <HomeBody />;
}
const PaneHome = () => <HomeBody rk={Nav.useCurrentRoute()?.kind} />;
function HomeBody({ rk }: { rk?: string | undefined }) {
  const { t } = useTranslation();
  const { push } = Nav.useNavigate();
  const cash = Collab.useCashContacts();
  const list = Collab.usePeerListings();
  const counts = [
    DC.useProxyPaymentPayerContacts().length,
    cash.offering.length + cash.wanting.length,
    list.offered.length + list.wanted.length,
  ] as const;
  const active = [
    rk === "proxyPayments",
    rk === "cash",
    /^(sharedL|l)isting/.test(rk ?? ""),
  ] as const;
  return (
    <Stack gap="$xl">
      <Text color="$colorSubtle">{t("collaborationBody")}</Text>
      <UI.Section grouped>
        {HOME.map(([kind, icon, iconTone, p, cap], i) => {
          const n = counts[i] ?? 0;
          const slug = cap.toLowerCase();
          const title: I18nKey =
            kind === "proxyPayments" ? "collaborationProxy" : kind;
          const desc = n
            ? t(
                `collaboration${p}${n === 1 ? "One" : n <= 4 ? "Few" : "Other"}`,
              ).replace("{count}", `${n}`)
            : t(`collaboration${cap}Hint`);
          return (
            <ListRow
              key={kind}
              icon={icon}
              iconTone={iconTone}
              title={t(title)}
              description={desc}
              active={!!active[i]}
              onPress={() => push({ kind })}
              testID={`open-${slug}`}
              tourTarget={`collaboration-${slug}`}
            />
          );
        })}
      </UI.Section>
    </Stack>
  );
}

// --- CashScreen ---
export function CashScreen() {
  const { t } = useTranslation();
  const { push } = Nav.useNavigate();
  const { cashIntent, setCashIntent } = useCashIntent();
  const { offering, wanting } = Collab.useCashContacts();
  const beacon = useBeaconSupport();
  const choice = cashIntent ?? "none";
  const groups = [
    [offering, "cashOffering", "cashOfferingEmpty"],
    [wanting, "cashWanting", "cashWantingEmpty"],
  ] as const;
  return (
    <AppScreen route={R_CASH}>
      <Col gap="$xxxl" maxWidth="$form">
        <Text color="$colorMuted">{t("cashLead")}</Text>
        <Stack gap="$sm">
          <Segmented
            label="cash"
            value={choice}
            options={CASH_OPTS}
            onChange={(v) => void setCashIntent(v === "none" ? null : v)}
          />
          <Cap>{t(`cashIntent${CASH_K[choice]}Hint`)}</Cap>
        </Stack>
        {!offering.length && !wanting.length ? (
          <UI.EmptyState icon="Banknote" title={t("cashNobodyYet")} />
        ) : (
          groups.map(([list, titleKey, emptyKey]) => (
            <Stack key={titleKey} gap="$sm">
              <Text variant="title" role="heading">
                {t(titleKey)}
              </Text>
              {!list.length ? (
                <Text color="$colorMuted">{t(emptyKey)}</Text>
              ) : (
                list.map(({ contact: { id }, name, pictureUrl, pubkey }) => (
                  <ListRow
                    key={pubkey}
                    leading={<Av name={name} pic={pictureUrl} size="md" />}
                    title={name}
                    onPress={id ? () => push({ kind: "chat", id }) : undefined}
                    testID="cash-contact"
                  />
                ))
              )}
            </Stack>
          ))
        )}
        {beacon ? <BeaconSwitchSection offerOnMount /> : <MutualNote />}
      </Col>
    </AppScreen>
  );
}

// --- ListingsScreen ---
export function ListingsScreen() {
  const { lang, t } = useTranslation();
  const { push } = Nav.useNavigate();
  const { displayCurrency, fiatRates } = useDisplayAmounts();
  const peers = Collab.usePeerListings();
  const records = Linksync.useListingRecords();
  const { groupCounts } = useV(contactGroupsAtom);
  const ownPk = useV(Sess.currentPubkeyAtom);
  const setHidden = Marks.useSetListingHidden();
  const setPinned = Marks.useSetListingPinned();
  const setPaused = Marks.useSetListingPaused();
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
      <Text key={key} variant="title" role="heading" paddingTop="$xl">
        {t(k)}
      </Text>,
    );
  const fold = (
    k: "hidden" | "paused",
    icon: UI.IconName,
    title: I18nKey,
    count: number,
  ) => {
    const onPress = () => setOpen((o) => ({ ...o, [k]: !o[k] }));
    const tr = (
      <Icon
        name={open[k] ? "ChevronUp" : "ChevronDown"}
        size="sm"
        color="$colorMuted"
      />
    );
    items.push(
      <Stack key={`${k}-fold`} paddingTop="$xl">
        <ListRow
          icon={icon}
          title={t(title)}
          value={count}
          chevron={false}
          trailing={tr}
          expanded={open[k]}
          onPress={onPress}
          testID={`${k}-listings`}
        />
      </Stack>,
    );
  };
  const addRow = (
    key: string,
    l: LS.Listing,
    desc: React.ReactNode,
    onPress: () => void,
    tid: string,
    stag: string,
    left?: UI.SwipeAction,
    right?: UI.SwipeAction,
  ) => {
    const pr = (
      <Text
        variant="label"
        bold
        numberOfLines={1}
        flexShrink={1}
        textAlign="right"
      >
        {L.formatListingPrice(l, display, t)}
      </Text>
    );
    items.push(
      <UI.SwipeRow
        key={key}
        swipeLeft={left}
        swipeRight={right}
        testID={`${tid}-swipe-${stag}`}
      >
        <ListRow
          leading={<Photo s={l.image ?? null} l={l.title} t />}
          title={l.title}
          description={desc}
          trailing={pr}
          onPress={onPress}
          testID={tid}
        />
      </UI.SwipeRow>,
    );
  };
  const addPeers = (
    entries: ReadonlyArray<Collab.PeerListing>,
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
      const av =
        ppl.length === 1 && ppl[0] ? (
          <Av name={ppl[0].name} pic={ppl[0].uri} size="xs" />
        ) : (
          <UI.AvatarGroup people={ppl} size="xs" max={4} />
        );
      const desc = (
        <Row
          gap="$xs"
          alignItems="center"
          minWidth={0}
          testID={seller ? "listing-seller" : "listing-via"}
        >
          {!seller && <Cap flexShrink={0}>{t("listingVia")}</Cap>}
          {av}
          <Cap numberOfLines={1} flex={1} minWidth={0}>
            {l.unit}
          </Cap>
        </Row>
      );
      const left =
        place === "hidden"
          ? undefined
          : sw("hide", () => setHidden(author, l.id, true));
      const right =
        place === "hidden"
          ? sw("show", () => setHidden(author, l.id, false))
          : sw(place === "pinned" ? "unpin" : "pin", () =>
              setPinned(author, l.id, place !== "pinned"),
            );
      addRow(
        `${place}:${author}:${l.id}`,
        l,
        desc,
        () => push({ kind: "listing", id: { author, listingId: l.id } }),
        "peer-listing",
        place,
        left,
        right,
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
    const l = L.listingOfRecord(r);
    if (l) (r.pausedAtSec !== null ? paused : active).push([r, l]);
  }
  const addOwn = (rows: typeof active) => {
    for (const [r, l] of rows) {
      const p = r.pausedAtSec !== null;
      const desc = `${t(sideKey(l.side))} · ${A.listingAudienceLabel(A.listingAudienceOfRecord(r), t, groupCounts)}`;
      const go = () =>
        push(
          ownPk
            ? { kind: "listing", id: { author: ownPk, listingId: r.id } }
            : { kind: "listingEdit", id: r.id },
        );
      addRow(
        r.id,
        l,
        desc,
        go,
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
  const hdr = items.length ? (
    <Text color="$colorMuted" paddingTop="$sm">
      {t("listingsLead")}
    </Text>
  ) : undefined;
  const ftr = items.length ? <MutualNote paddingTop="$xl" /> : undefined;
  const emp = (
    <UI.EmptyState
      icon="Package"
      title={t("listingsEmpty")}
      description={t("listingsMutualOnly")}
    />
  );
  return (
    <AppScreen route={R_LIST} fill>
      <Stack flex={1} gap="$none" position="relative">
        <UI.VirtualList
          testID="listings-list"
          data={items}
          keyOf={elKey}
          renderItem={self}
          header={hdr}
          footer={ftr}
          empty={emp}
          bottomInset={UI.floatingActionButtonClearance}
        />
        <UI.FloatingActionButton
          icon="Plus"
          label={t("listingAddNew")}
          onPress={() => push({ kind: "listingNew" })}
          testID="listing-add"
          tourTarget="listing-add"
        />
      </Stack>
    </AppScreen>
  );
}

// --- ListingScreen & SharedListingScreen ---
const meta = (icon: UI.IconName, text: string, id: string) => (
  <Row gap="$xs" alignItems="center" testID={`listing-${id}`}>
    <Icon name={icon} size="sm" color="$colorMuted" />
    <Cap>{text}</Cap>
  </Row>
);

function ListingDetail({ author, listingId, copy }: Detail) {
  const { lang, t } = useTranslation();
  const { push } = Nav.useNavigate();
  const { displayCurrency, fiatRates } = useDisplayAmounts();
  const ownPk = useV(Sess.currentPubkeyAtom);
  const ownProfile = useEffectiveProfile();
  const records = useV(LR.listingRecordsAtom);
  const peers = Collab.useAllPeerListings();
  const isOwn = author === ownPk;

  const ownRec = isOwn ? records?.find((x) => x.id === listingId) : undefined;
  const ownL = ownRec ? L.listingOfRecord(ownRec) : null;
  const peer = isOwn
    ? undefined
    : peers.find((x) => x.author === author && x.listing.id === listingId);
  const live = isOwn ? ownL : (peer?.listing ?? null);
  const own =
    ownRec && ownL
      ? {
          id: ownRec.id,
          paused: ownRec.pausedAtSec !== null,
          aud: A.listingAudienceOfRecord(ownRec),
        }
      : null;
  const via = copy ? [] : (peer?.via ?? []);
  const shared =
    copy ?? (live && new LS.SharedListing({ author, listing: live }));
  const npub = LS.encodeNpub(author);
  const byNpub = new Map<string, LSync.ContactId>();
  for (const c of DC.useContacts()) {
    const n = normalizeNpubIdentifier(c.npub ?? "");
    const id = LSync.ContactId.fromUnknown(c.id);
    if (n && id.ok && !isDeletedContact(c)) byNpub.set(n, id.value);
  }
  const cid = byNpub.get(npub) ?? null;
  const info = DC.useNpubMessageContactInfo()(npub);
  const blocked = useV(blockListAtom).includes(author);
  const unkId = blocked ? null : buildUnknownContactId(author);
  const setPinned = Marks.useSetListingPinned();
  const setPaused = Marks.useSetListingPaused();
  const setHidden = Marks.useSetListingHidden();
  const k = LSync.listingKey(author, listingId);
  const pinned = Marks.usePinnedListingKeys().has(k);
  const hidden = Marks.useHiddenListingKeys().has(k);
  const stranger = useStrangerProfile(npub, !isOwn && !cid && !blocked);
  const { groupCounts } = useV(contactGroupsAtom);
  const setUnkNames = Atom.useAtomSet(unknownNamesAtom);
  const sName = stranger?.name ?? null;
  const attach = useAttachListingToChat((id) => {
    if (id === unkId)
      setUnkNames((m) => (npub in m ? m : { ...m, [npub]: sName }));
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
      <Av name={aName} pic={aPic} size="md" />
      <Text
        variant="caption"
        color="$colorSubtle"
        numberOfLines={1}
        textAlign="center"
        alignSelf="stretch"
      >
        {isOwn ? t("nearbyYou") : firstName(aName)}
      </Text>
    </>
  );
  const rIcon = <Icon name="Reply" size="sm" color="$colorMuted" />;
  const price = L.formatListingPrice(
    l,
    { displayCurrency, fiatRates, lang },
    t,
  );

  return (
    <Col gap="$lg" maxWidth="$contentWidth">
      {l.image && <Photo s={l.image} l={l.title} />}
      <Stack gap="$sm" alignItems="flex-start">
        <SidePill side={l.side} />
        <Row gap="$md" alignItems="flex-start" alignSelf="stretch">
          <Text variant="heading" role="heading" flex={1}>
            {l.title}
          </Text>
          {cid && !isOwn ? (
            <UI.Pressable
              onPress={() => push({ kind: "contact", id: cid })}
              aria-label={aName}
              {...aBox}
            >
              {aBody}
            </UI.Pressable>
          ) : (
            <Stack {...aBox}>{aBody}</Stack>
          )}
        </Row>
        <UnitCyclePressable cycles={L.listingPriceFollowsDisplayUnit(l)}>
          <Row gap="$sm" alignItems="baseline" flexWrap="wrap">
            <Text variant="title" bold testID="listing-price">
              {price}
            </Text>
            <Text color="$colorMuted">{l.unit}</Text>
          </Row>
        </UnitCyclePressable>
        {isOwn &&
          own &&
          meta(
            "Eye",
            A.listingAudienceLabel(own.aud, t, groupCounts),
            "audience",
          )}
        {own?.paused && meta("Pause", t("listingPausedHint"), "paused")}
      </Stack>
      {l.description && (
        <Text userSelect="text" testID="listing-description">
          {l.description}
        </Text>
      )}
      <Stack gap="$sm">
        {isOwn ? (
          live &&
          own && (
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
            {!cid && via.length > 0 && (
              <Stack gap="$xs" paddingTop="$sm" testID="listing-via-contacts">
                <Cap>{t("listingViaLead")}</Cap>
                {via.map(({ pubkey, name, pictureUrl }) => {
                  const id = byNpub.get(LS.encodeNpub(pubkey));
                  return id ? (
                    <ListRow
                      key={pubkey}
                      leading={<Av name={name} pic={pictureUrl} size="sm" />}
                      title={name}
                      trailing={rIcon}
                      chevron={false}
                      onPress={() => attach(id, shared)}
                      testID="listing-ask-via"
                    />
                  ) : null;
                })}
              </Stack>
            )}
          </>
        )}
      </Stack>
    </Col>
  );
}

function DetailShell(p: {
  route: R.Route | null;
  loading: boolean;
  detail: Detail | null;
}) {
  const { t } = useTranslation();
  if (!p.route) return <Redirect href={R.routePath(R_LIST)} />;
  return (
    <AppScreen route={p.route}>
      {p.loading ? (
        <UI.LoadingState label={t("loading")} />
      ) : p.detail ? (
        <ListingDetail {...p.detail} />
      ) : (
        <NotFound />
      )}
    </AppScreen>
  );
}
export function ListingScreen() {
  const route = Nav.useRoute("listing");
  const own = useV(Sess.currentPubkeyAtom);
  const recs = useV(LR.listingRecordsAtom);
  const read = useV(LR.peerListingsStoredReadAtom);
  const peers = Collab.useAllPeerListings();
  const refs = React.useMemo<ReadonlyArray<R.ListingRef> | null>(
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
  const d = item._tag === "Found" ? { ...item.value, copy: null } : null;
  return (
    <DetailShell route={route} loading={item._tag === "Loading"} detail={d} />
  );
}
export function SharedListingScreen() {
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
  const d =
    item._tag === "Found"
      ? {
          author: item.value.author,
          listingId: item.value.listing.id,
          copy: item.value,
        }
      : null;
  return (
    <DetailShell route={route} loading={item._tag === "Loading"} detail={d} />
  );
}

// --- ListingNewScreen & ListingEditScreen ---
const initForm = (
  ex: LSync.ListingRecord | null,
  cur: Parameters<typeof L.defaultListingUnit>[0],
  units: ReadonlyArray<string>,
) => {
  const p = ex ? L.listingPriceInput(ex.amount, ex.currency, units) : null;
  const l = ex && L.listingOfRecord(ex);
  const a = ex ? A.listingAudienceOfRecord(ex) : null;
  const side: LS.ListingSide = ex && isSide(ex.side) ? ex.side : "offer";
  const aud: A.ListingAudience["kind"] = a?.kind ?? "contacts";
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
    cur: p ? p.unit : L.defaultListingUnit(cur, units),
    keepImg: true,
  };
};
type Form = ReturnType<typeof initForm>;
const useLeaveOnce = () => {
  const { replace } = Nav.useNavigate();
  const left = React.useRef(false);
  const leave = React.useCallback(
    (to: R.Destination) =>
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
  const { lang, t } = useTranslation();
  const { displayCurrency } = useDisplayAmounts();
  const units = L.listingPriceUnits(useV(allowedDisplayCurrenciesAtom));
  const repo = Linksync.useListingsRepository();
  const ownPk = useV(Sess.currentPubkeyAtom);
  const nsec = useV(Sess.currentNsecAtom);
  const { groupNames, groupCounts } = useV(contactGroupsAtom);

  const [f, setF] = React.useState(() => initForm(ex, displayCurrency, units));
  const patch = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  const storedImg = ex ? (L.listingOfRecord(ex)?.image ?? null) : null;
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
    () => () => {
      if (ref.current) releaseStagedFile(ref.current);
    },
    [],
  );

  const group = f.group ?? groupNames[0] ?? null;
  const gOpts = (
    f.group && !groupNames.includes(f.group)
      ? [...groupNames, f.group]
      : groupNames
  ).map((v) => ({ value: v, label: A.contactGroupLabel(v, groupCounts) }));
  const cOpts = units.includes(f.cur) ? units : [...units, f.cur];
  const cLbl = L.listingCurrencyLabel(f.cur, lang);
  const nextCur = () => {
    const n = cOpts[(cOpts.indexOf(f.cur) + 1) % cOpts.length];
    if (n) patch({ cur: n, amount: L.filterListingAmountInput(f.amount, n) });
  };
  const byAgr = !f.amount.trim();
  const norm = byAgr ? "0" : L.normalizeListingAmount(f.amount, f.cur);
  const noGrp = f.aud === "group" && !group;
  const err = (bad: boolean, k: I18nKey) =>
    attempted && bad ? t(k) : undefined;
  const canSave = !!(
    f.title.trim() &&
    f.unit.trim() &&
    norm !== null &&
    !noGrp
  );
  const aud: A.ListingAudience =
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

  const save = useSingleFlight(async () => {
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
        const { fileType, encryptedSize, width, height } = up;
        log("listings.imageUploaded", "Listing photo uploaded", {
          fileType,
          encryptedSize,
          width,
          height,
        });
        imgVal = L.encodeListingImage(up);
      } catch (e) {
        log(
          "listings.imageUploadFailed",
          "Listing photo could not be uploaded",
          { error: getUnknownErrorMessage(e, "unknown") },
        );
        return setError(t("listingImageUploadFailed"));
      } finally {
        setUploading(false);
      }
    }
    const desc = f.desc.trim() || null;
    const audCol = A.listingAudienceColumn(aud);
    const cols = {
      side: f.side,
      title: f.title.trim(),
      amount: norm,
      currency: L.listingWireCurrency(f.cur),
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
            createdAtSec: nowSeconds(),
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
  const remove = useSingleFlight(async () => {
    if (left.current || !ex) return;
    onRemoving?.(true);
    const out = await runWrite(repo.remove(ex.id));
    if (!out.ok) {
      onRemoving?.(false);
      return setError(out.error);
    }
    log("listings.removed", "Listing removed");
    leave(R_LIST);
  });

  const busy = save.busy || remove.busy;
  const preview = picked?.previewUri ?? img;
  const clearImg = () => {
    setFile(null);
    patch({ keepImg: false });
  };
  const onSave = () => void save.run();
  const onRm = () => void remove.run();
  const curBtn = (
    <Button
      variant="ghost"
      size="sm"
      onPress={nextCur}
      disabled={cOpts.length < 2}
      tooltip={t("listingCurrency")}
      aria-label={`${t("listingCurrency")}: ${cLbl}`}
      testID="listing-currency"
    >
      {cLbl}
    </Button>
  );
  const txt = (
    k: "title" | "desc" | "unit",
    lbl: "listingTitle" | "listingDescription" | "listingUnit",
    max: number,
    extra?: Partial<UI.TextFieldProps>,
  ) => (
    <UI.TextField
      label={t(lbl)}
      placeholder={t(`${lbl}Placeholder`)}
      value={f[k]}
      onChangeText={(v) => patch({ [k]: v })}
      maxLength={max}
      testID={`listing-${k === "desc" ? "description" : k}`}
      {...extra}
    />
  );
  const saveLbl = t(
    uploading ? "listingImageUploading" : ex ? "listingSave" : "listingAdd",
  );

  return (
    <Col gap="$lg" maxWidth="$form">
      <Stack ref={sideRef}>
        <Segmented
          label="listingSide"
          value={f.side}
          options={SIDE_OPTS}
          onChange={(side) => patch({ side })}
        />
      </Stack>
      {txt("title", "listingTitle", 120, {
        error: err(!f.title.trim(), "listingTitleMissing"),
      })}
      {txt("desc", "listingDescription", LS.LISTING_DESCRIPTION_MAX_LENGTH, {
        multiline: true,
      })}
      <Row
        gap="$sm"
        alignItems="flex-start"
        $compact={{ flexDirection: "column", alignItems: "stretch" }}
      >
        <Stack {...HALF}>
          <UI.TextField
            label={t("listingPrice")}
            placeholder={t("listingPriceByAgreement")}
            inputMode={
              L.listingFractionDigits(f.cur) > 0 ? "decimal" : "numeric"
            }
            value={f.amount}
            onChangeText={(v) =>
              patch({ amount: L.filterListingAmountInput(v, f.cur) })
            }
            error={err(norm === null, "listingPriceInvalid")}
            trailing={curBtn}
            testID="listing-amount"
          />
        </Stack>
        <Stack {...HALF}>
          {txt("unit", "listingUnit", 40, {
            error: err(!f.unit.trim(), "listingUnitMissing"),
          })}
        </Stack>
      </Row>
      <Stack gap="$sm" ref={audRef}>
        <Text variant="label">{t("listingAudience")}</Text>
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
        <Cap
          color={noGrp ? "$dangerText" : "$colorMuted"}
          testID="listing-audience-hint"
        >
          {t(
            noGrp
              ? "listingAudienceNoGroups"
              : `listingAudience${AUD[f.aud]}Hint`,
          )}
        </Cap>
      </Stack>
      {photo.sheet}
      {picked || img ? (
        <Stack gap="$sm">
          {preview && <Photo s={preview} l={t("listingImage")} />}
          <Row gap="$sm">
            <Btn b="imgRep" disabled={busy} onPress={photo.pick} />
            <Btn b="imgRm" disabled={busy} onPress={clearImg} />
          </Row>
        </Stack>
      ) : (
        <Btn b="imgAdd" disabled={busy} onPress={photo.pick} />
      )}
      {error && <Cap color="$dangerText">{error}</Cap>}
      <Button
        icon="Check"
        disabled={!canSave || busy}
        loading={save.busy}
        onDisabledPress={() => setAttempted(true)}
        onPress={onSave}
        testID="listing-save"
      >
        {saveLbl}
      </Button>
      {ex && (
        <Btn b="rm" disabled={busy} loading={remove.busy} onPress={onRm} />
      )}
    </Col>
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
  const { t } = useTranslation();
  const route = Nav.useRoute("listingEdit");
  const rec = Nav.useRouteItem(
    "listingEdit",
    "id",
    useV(LR.listingRecordsAtom),
    getId,
  );
  const exit = useLeaveOnce();
  const { leave } = exit;
  const setStatus = useSetStatus();
  const [shown, setShown] = React.useState(false);
  const [removing, setRemoving] = React.useState(false);
  if (rec._tag === "Found" && !shown) setShown(true);
  const gone = rec._tag === "NotFound" && shown && !removing;
  React.useEffect(() => {
    if (gone && leave(R_LIST)) setStatus(t("listingNotFound"));
  }, [gone, leave, setStatus, t]);
  if (rec._tag === "NotFound" && shown) return null;
  if (!route || rec._tag === "NotFound")
    return <Redirect href={R.routePath((route && R.upOf(route)) ?? R_LIST)} />;
  return (
    <AppScreen route={route}>
      {rec._tag === "Loading" ? (
        <UI.LoadingState label={t("loading")} />
      ) : (
        <ListingForm
          key={rec.value.id}
          ex={rec.value}
          exit={exit}
          onRemoving={setRemoving}
        />
      )}
    </AppScreen>
  );
}
