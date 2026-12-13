import { encodeNpub } from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import * as LChat from "@linky-fit/linky-core/lib/chat";
import * as LCon from "@linky-fit/linky-core/lib/contacts";
import type { CashuTokenMessageInfo } from "@linky-fit/linky-core/lib/wallet";
import * as RCon from "@linky-fit/linky-core/react/contacts";
import { useActiveBankPaymentOfferContacts } from "@linky-fit/linky-core/react/messages";
import * as RMisc from "@linky-fit/linky-core/react/misc";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile";
import * as RWal from "@linky-fit/linky-core/react/wallet";
import * as SCon from "@linky-fit/linky-core/state/contacts";
import { platformAtom } from "@linky-fit/linky-core/state/session";
import * as SShell from "@linky-fit/linky-core/state/shell";
import * as SWal from "@linky-fit/linky-core/state/wallet";
import * as U from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import { Redirect } from "expo-router";
import * as React from "react";
import { BeaconOffer } from "../beacon/BeaconSwitch";
import * as UseBe from "../beacon/useBeacon";
import { CashuTokenPill, MessageEntityPreview } from "../chat/MessagePills";
import { useDiagnosticsState } from "../diagnostics/diagnostics";
import { OnboardingChecklist } from "../guide/Guide";
import { AppScreen } from "../navigation/AppScreen";
import * as Nav from "../navigation/navigate";
import { contactScanTargetAtom } from "../scan/useScanner";
import { sendIssuedTokenOnce, useLoadedBalance } from "../wallet/hooks";
import * as Helpe from "./helpers";
const h = React.createElement;
const { useAtom, useAtomSet, useAtomValue: useV } = LR;
const { useCallback, useContext, useEffect, useMemo, useState } = React;
type N = React.ReactNode;
type Cand = RCon.ContactSearchCandidate;
const CONTACTS_ROUTE = { kind: "contacts" } as const;
const NEW_ROUTE = { kind: "contactNew" } as const;
const BLOCKED_ROUTE = { kind: "settingsBlocked" } as const;
const TRADE_BADGES = {
  buy: { key: "beaconTradeBuy", tone: "accent" },
  sell: { key: "beaconTradeSell", tone: "info" },
} as const;
const PANE_KINDS = new Set(["contact", "contactEdit", "contactPay", "chat"]);
const candName = (c: Cand, fb: string) =>
  (c.name || c.query || "").trim() || fb;
const txt = (c: N, p?: React.ComponentProps<typeof UI.Text>) =>
  h(UI.Text, p ?? null, c);
const cap = (c: N, p?: React.ComponentProps<typeof UI.Text>) =>
  txt(c, { variant: "caption", color: "$colorMuted", ...p });
const cap1 = (c: N, flexShrink?: number) =>
  cap(c, { numberOfLines: 1, flexShrink });
const col = (gap: "$xxs" | "$xs" | "$sm" | "$md", ...c: N[]) =>
  h(UI.Stack, { gap }, ...c);
const row = (gap: "$xs" | "$sm", ...c: N[]) => h(UI.Row, { gap }, ...c);
const btn = (label: string, onPress: () => void, p?: UI.ButtonProps) =>
  h(UI.Button, { onPress, ...p }, label);
const av = (
  name: string,
  uri?: string | null,
  size?: React.ComponentProps<typeof UI.Avatar>["size"],
) => h(UI.Avatar, { name, uri: uri ?? undefined, ...(size ? { size } : {}) });
const ic = (
  name: UI.IconName,
  color?: React.ComponentProps<typeof UI.Icon>["color"],
  size?: React.ComponentProps<typeof UI.Icon>["size"],
) =>
  h(UI.Icon, { name, ...(color ? { color } : {}), ...(size ? { size } : {}) });
const ibtn = (
  icon: UI.IconName,
  accessibilityLabel: string,
  onPress: () => void,
  p?: Partial<React.ComponentProps<typeof UI.IconButton>>,
) => h(UI.IconButton, { icon, size: "sm", accessibilityLabel, onPress, ...p });
const copyBtn = (
  icon: UI.IconName,
  label: string,
  shown: string,
  onPress: () => void,
) =>
  btn(shown, onPress, {
    variant: "ghost",
    size: "sm",
    icon,
    "aria-label": label,
  });
const nearbyAv = (
  key: string,
  name: string,
  imageUrl: string | null | undefined,
  label: string,
  badge: UI.NearbyBadge | undefined,
  onPress: () => void,
  isSelf?: boolean,
) =>
  h(UI.NearbyAvatar, {
    key,
    name,
    imageUrl: imageUrl ?? undefined,
    label,
    badge,
    onPress,
    ...(isSelf ? { isSelf } : {}),
  });
function CandidateRow(p: {
  candidate: Cand;
  isSavingContact: boolean;
  onAdd: (c: Cand) => void;
  onOpen: (c: Cand) => void;
  testID?: string;
}) {
  const { t } = RMisc.useTranslation();
  const c = p.candidate;
  const name = candName(c, t("contact"));
  const opens = Boolean(c.existingContactId || c.isSelf);
  const checked = RCon.useVerifiedNip05(
    c.nip05Verified ? null : c.npub,
    c.nip05,
  );
  const nip05 = c.nip05Verified ? c.nip05 : checked;
  const showLn =
    Boolean(c.lnAddress) && c.lnAddress.toLowerCase() !== nip05?.toLowerCase();
  const nipRow =
    nip05 &&
    h(
      UI.Row,
      { gap: "$xs", alignItems: "center" },
      cap1(U.formatShortLightningAddress(nip05), 1),
      h(
        UI.Stack,
        { "aria-label": t("verifiedNip05"), role: "img" },
        ic("Check", "$accent", "sm"),
      ),
    );
  const badge = c.usesLinky
    ? h(UI.BrandMark, {
        size: "icon",
        accessibilityLabel: t("contactUsesLinky"),
      })
    : h(
        UI.Stack,
        { "aria-label": t("contactUsesNostr"), role: "img" },
        ic("Nostr", "$colorMuted"),
      );
  const act = h(
    UI.Row,
    { gap: "$sm", alignItems: "center" },
    badge,
    btn(t(opens ? "openContact" : "saveContact"), () => p.onAdd(c), {
      icon: opens ? "User" : "UserPlus",
      loading: p.isSavingContact,
      testID: opens ? "contact-candidate-open" : "contact-candidate-save",
    }),
  );
  return h(UI.ListRow, {
    testID: p.testID,
    accessibilityLabel: name,
    onPress: () => p.onOpen(c),
    chevron: false,
    leading: av(name, c.pictureUrl),
    title: txt(name, { fontWeight: "$semibold", numberOfLines: 1 }),
    description: col(
      "$xxs",
      nipRow,
      showLn && cap1(U.formatShortLightningAddress(c.lnAddress)),
      cap1(U.formatShortNpub(c.npub)),
    ),
    action: act,
  });
}
function NearbyContacts() {
  const { t } = RMisc.useTranslation();
  const { push } = Nav.useNavigate();
  const { enabled, status, trade } = UseBe.useBeacon();
  const ownTrade = enabled && status.running ? trade : "none";
  const nearby = UseBe.useNearbyContacts();
  const contactRows = RMisc.useContactRows();
  const { effectiveProfileName, effectiveProfilePicture } =
    useEffectiveProfile();
  const pictures = RCon.useNostrPictureByNpub();
  if (nearby.length === 0 && ownTrade === "none") return null;
  const badge = (s: LCon.BeaconState): UI.NearbyBadge | undefined =>
    s === "nearby"
      ? undefined
      : { label: t(TRADE_BADGES[s].key), tone: TRADE_BADGES[s].tone };
  const lbl = t("nearby");
  return h(
    UI.Section,
    { title: lbl },
    h(
      UI.NearbyRow,
      { accessibilityLabel: lbl },
      ownTrade !== "none" &&
        nearbyAv(
          "__self",
          effectiveProfileName ?? "",
          effectiveProfilePicture,
          t("nearbyYou"),
          badge(ownTrade),
          () => push({ kind: "cash" }),
          true,
        ),
      ...nearby.map(({ pubkey, contactId, state }) => {
        const npub = encodeNpub(pubkey);
        const name =
          contactRows.find(({ id }) => id === contactId)?.name ??
          U.formatShortNpub(npub);
        return nearbyAv(
          pubkey,
          name,
          pictures[npub],
          U.firstName(name),
          badge(state),
          () => push({ kind: "chat", id: contactId }),
        );
      }),
    ),
  );
}
const NearbyContactsSection = () =>
  UseBe.useBeaconSupport() ? h(NearbyContacts) : null;
interface RowProps {
  readonly contact: RCon.DisplayContact;
  readonly name: string;
  readonly avatarName: string;
  readonly avatarUrl: string | null;
  readonly status: string | null;
  readonly preview: string;
  readonly direction: "in" | "out" | null;
  readonly entityText: string;
  readonly tokenInfo: CashuTokenMessageInfo | null;
  readonly time: string;
  readonly unread: boolean;
  readonly active: boolean;
  readonly onSelect: (contact: RCon.DisplayContact) => void;
}
function EntityRowPreview(p: {
  content: string;
  direction: "in" | "out" | null;
  tokenInfo: CashuTokenMessageInfo | null;
}) {
  const { getMintIconUrl } = RWal.useMintIcons();
  const getNpub = RCon.useNpubMessageContactInfo();
  const getToken = useCallback(() => p.tokenInfo, [p.tokenInfo]);
  return h(MessageEntityPreview, {
    content: p.content,
    direction: p.direction,
    getCashuTokenMessageInfo: getToken,
    getMintIconUrl,
    getNpubMessageContactInfo: getNpub,
  });
}
function TokenRowPreview(p: {
  directionIcon: N;
  tokenInfo: CashuTokenMessageInfo;
}) {
  const { formatDisplayedAmountText } = RMisc.useDisplayAmounts();
  const { getMintIconUrl, markMintIconFailed } = RWal.useMintIcons();
  const tk = p.tokenInfo;
  return row(
    "$xs",
    p.directionIcon,
    h(CashuTokenPill, {
      size: "sm",
      mintIcon: getMintIconUrl(tk.mintUrl),
      label: formatDisplayedAmountText(tk.amount ?? 0),
      tone: !tk.isValid || tk.isHiddenTestMint ? "neutral" : "accent",
      onMintIconError: markMintIconFailed,
    }),
  );
}
const ContactListRow = React.memo(function ContactListRow(p: RowProps) {
  const ref = UI.useTourTarget("contact-card");
  const { contact, direction, entityText, tokenInfo, preview, onSelect } = p;
  const onPress = useCallback(() => onSelect(contact), [contact, onSelect]);
  const dirIcon = direction
    ? ic(
        direction === "out" ? "ArrowUpRight" : "ArrowDownRight",
        "$colorMuted",
        "sm",
      )
    : null;
  const previewNode: N = LChat.hasMessageEntityPreview(entityText)
    ? h(EntityRowPreview, { content: entityText, direction, tokenInfo })
    : tokenInfo
      ? h(TokenRowPreview, { directionIcon: dirIcon, tokenInfo })
      : preview
        ? row("$xs", dirIcon, cap1(preview, 1))
        : undefined;
  return (
    <UI.Stack
      ref={ref}
      testID={`contact-row-${contact.isUnknownContact ? "unknown" : "saved"}`}
      data-unread={p.unread ? "true" : undefined}
    >
      <UI.ContactRow
        name={p.name}
        avatarName={p.avatarName}
        avatarUri={p.avatarUrl ?? undefined}
        status={p.status ?? undefined}
        preview={previewNode}
        time={p.time || undefined}
        unread={p.unread}
        badge={contact.isUnknownContact ? "?" : undefined}
        selected={p.active}
        onPress={onPress}
      />
    </UI.Stack>
  );
});
type ListItem =
  | { readonly kind: "section"; readonly key: string; readonly title: string }
  | { readonly kind: "contact"; readonly key: string; readonly row: RowProps };
const keyOf = (i: ListItem) => i.key;
function TokenContactSendBanner() {
  const { t } = RMisc.useTranslation();
  const { push } = Nav.useNavigate();
  const { formatDisplayedAmountText } = RMisc.useDisplayAmounts();
  const { cancelPendingCashuContactSend, pendingCashuContactSend: pending } =
    RWal.useTokenContactSend((id) => push({ kind: "chat", id }));
  if (!pending) return null;
  const amt = formatDisplayedAmountText(pending.amountSat);
  return h(
    UI.Stack,
    {
      testID: "token-contact-send-banner",
      paddingHorizontal: "$xl",
      paddingTop: "$sm",
    },
    h(UI.Notice, {
      solid: true,
      icon: "Send",
      title: t("cashuContactSendPendingBanner").replace("{amount}", amt),
      action: {
        label: t("cancel"),
        onPress: () => void cancelPendingCashuContactSend(),
      },
    }),
  );
}
function SearchPeer({ search }: { search: string }) {
  const { t } = RMisc.useTranslation();
  const navigate = Helpe.useContactsNavigate(CONTACTS_ROUTE);
  const { candidate, searching } = RCon.useContactsSearchPeer(search);
  const editor = RCon.useContactEditor(
    RCon.useContactEditorParams({
      screen: "other",
      selectedContactId: null,
      navigate,
    }),
  );
  const openCandidate = RCon.useOpenContactCandidate(navigate);
  if (candidate)
    return h(
      UI.Section,
      { title: t("contactsSearchNotSaved") },
      h(CandidateRow, {
        testID: "contacts-search-peer",
        candidate,
        isSavingContact: editor.isSavingContact,
        onAdd: (f) => void editor.addNewContactFromSearchResult(f),
        onOpen: openCandidate,
      }),
    );
  return searching
    ? h(UI.LoadingState, { label: t("contactSearching") })
    : h(UI.EmptyState, { title: t("contactSearchNoResult") });
}
function ContactsFilter(p: {
  alwaysOpen: boolean;
  options: ReadonlyArray<{ label: string; value: string }>;
  showGroupFilter: boolean;
}) {
  const { t } = RMisc.useTranslation();
  const [search, setSearch] = useAtom(SCon.contactsSearchAtom);
  const [activeGroup, setActiveGroup] = useAtom(SCon.activeContactGroupAtom);
  const filterOpen = useV(SCon.contactsFilterOpenAtom) || p.alwaysOpen;
  const [openedClosed] = useState(!filterOpen);
  const trimmed = search.trim();
  if (!filterOpen) {
    if (!trimmed && activeGroup === null) return null;
    const gl =
      p.options.find((o) => o.value === activeGroup)?.label ?? activeGroup;
    const rm = (
      label: string,
      accessibilityLabel: string,
      onPress: () => void,
    ) =>
      h(UI.Chip, {
        label,
        selected: true,
        removable: true,
        accessibilityLabel,
        onPress,
      });
    return h(
      UI.Row,
      { gap: "$sm", flexWrap: "wrap", paddingVertical: "$xs" },
      trimmed
        ? rm(`“${trimmed}”`, t("contactsSearchClear"), () => setSearch(""))
        : null,
      gl !== null
        ? rm(gl, t("contactsFilterRemove").replace("{filter}", gl), () =>
            setActiveGroup(null),
          )
        : null,
    );
  }
  const ph = t("contactsSearchPlaceholder");
  const clearBtn = trimmed
    ? ibtn("X", t("contactsSearchClear"), () => setSearch(""), {
        fullTouchTarget: true,
        onMouseDown: UI.keepInputFocus,
        variant: "secondary",
      })
    : null;
  return h(
    UI.Stack,
    { gap: "$sm", paddingBottom: "$xs" },
    h(UI.TextField, {
      label: ph,
      hideLabel: true,
      placeholder: ph,
      value: search,
      onChangeText: setSearch,
      autoFocus: openedClosed,
      autoCapitalize: "none",
      autoCorrect: false,
      enterKeyHint: "search",
      testID: "contacts-search",
      trailing: clearBtn,
    }),
    p.showGroupFilter &&
      h(
        UI.ScrollView,
        {
          horizontal: true,
          showsHorizontalScrollIndicator: false,
          "aria-label": t("group"),
        },
        h(
          UI.Row,
          { gap: "$sm", paddingVertical: "$xs" },
          ...p.options.map((o) =>
            h(UI.Chip, {
              key: o.value,
              label: o.label,
              selected: activeGroup === o.value,
              onPress: () =>
                setActiveGroup(activeGroup === o.value ? null : o.value),
            }),
          ),
        ),
      ),
  );
}
const LIST_HEADER = h(
  React.Fragment,
  null,
  h(OnboardingChecklist),
  h(NearbyContactsSection),
);
function PaneContactsList() {
  const r = Nav.useCurrentRoute();
  const openId = r && PANE_KINDS.has(r.kind) && "id" in r ? r.id : null;
  return h(ContactsListBody, { inPane: true, openId });
}
export const ContactsList = ({
  inPane = false,
}: {
  readonly inPane?: boolean;
}) =>
  inPane
    ? h(PaneContactsList)
    : h(ContactsListBody, { inPane: false, openId: null });
function ContactsListBody(p: { inPane: boolean; openId: string | null }) {
  const { t } = RMisc.useTranslation();
  const search = useV(SCon.contactsSearchAtom);
  const {
    contactFilterOptions: opts,
    showGroupFilter,
    visibleContacts,
  } = RCon.useContactsListView(true);
  const sections = RCon.useVisibleContactSections(
    useActiveBankPaymentOfferContacts(),
    visibleContacts,
  );
  const { displayContactById } = RCon.useDisplayContacts();
  const pictures = RCon.useNostrPictureByNpub();
  const statuses = RCon.useNostrStatusByNpub();
  const lastMessages = useV(SCon.lastVisibleMessageByContactIdAtom);
  const unread = useV(SCon.unreadByContactIdAtom);
  const { displayCurrency, lang } = useV(SShell.displayPrefsAtom);
  const fiatRates = useV(SShell.fiatRatesAtom);
  const salt = useV(Nav.deviceSaltAtom);
  const { push } = Nav.useNavigate();
  const nav = Helpe.useContactsNavigate(CONTACTS_ROUTE);
  const openContactDetail = RCon.useOpenContactDetail(nav);
  const openNewContactPage = RCon.useOpenNewContactPage(nav);
  const registry = useContext(LR.RegistryContext);
  const { pendingCashuTokenContactPickId: pickId, sendCashuTokenToContact } =
    RWal.useTokenContactSend((id) => push({ kind: "chat", id }));
  const onSelect = useCallback(
    (c: RCon.DisplayContact) => {
      if (!pickId) return openContactDetail(c);
      const tokenId = registry.get(SWal.tokenContactPickAtom);
      if (tokenId === null) return;
      registry.set(SWal.tokenContactPickAtom, null);
      void sendIssuedTokenOnce(registry, tokenId, () =>
        sendCashuTokenToContact(c, tokenId),
      );
    },
    [openContactDetail, pickId, registry, sendCashuTokenToContact],
  );
  const getTokenInfo = RWal.useCashuTokenMessageInfo();
  const tokenInfoFor = useMemo(
    () => U.boundedMemo(getTokenInfo, 1_000),
    [getTokenInfo],
  );
  const formatName = useMemo(
    () => U.createContactNameFormatter(Array.from(displayContactById.values())),
    [displayContactById],
  );
  const items = useMemo(() => {
    const list: ListItem[] = [];
    const fmt = (sat: number) =>
      U.formatDisplayAmountText(sat, { displayCurrency, fiatRates, lang });
    const add = (cs: ReadonlyArray<U.ContactRowLike>, title?: string) => {
      if (cs.length === 0) return;
      if (title) list.push({ kind: "section", key: `section-${title}`, title });
      for (const c of cs) {
        const id = (c.id ?? "").trim();
        const npub = U.normalizeNpubIdentifier(c.npub ?? "");
        const last = lastMessages.get(id);
        const content = (last?.content ?? "").trim();
        const rawDir = (last?.direction ?? "").trim();
        const dir = rawDir === "in" || rawDir === "out" ? rawDir : null;
        const pv = last
          ? LChat.formatChatMessagePreviewText({
              content,
              deleted: LChat.isDeletedMessage(last),
              direction: dir,
              formatDisplayedAmountText: fmt,
              t,
            })
          : "";
        const name =
          formatName(c) ||
          U.formatShortNpub(c.npub ?? "") ||
          (c.lnAddress ?? "").trim();
        list.push({
          kind: "contact",
          key: c.id ?? "",
          row: {
            contact: c,
            name,
            avatarName: U.getContactName(c) || name,
            avatarUrl: LCon.contactPictureUrl(npub, pictures),
            status: npub
              ? LCon.parseProfileGeneralStatus(statuses[npub] ?? null).text
              : null,
            preview: pv.length > 40 ? `${pv.slice(0, 40)}…` : pv,
            direction: pv ? dir : null,
            entityText: last ? LChat.chatMessagePlainText(content) : "",
            tokenInfo: last ? tokenInfoFor(content) : null,
            time: last
              ? U.formatContactMessageTimestamp(last.createdAtSec)
              : "",
            unread: unread.has(id),
            active:
              p.openId !== null &&
              id !== "" &&
              Nav.paramId("chat", "id", id, salt) === p.openId,
            onSelect,
          },
        });
      }
    };
    add(sections.pinned);
    add(sections.proxyPayments, t("proxyPayments"));
    add(sections.conversations, t("conversations"));
    add(sections.others, t("otherContacts"));
    return list;
  }, [
    displayCurrency,
    fiatRates,
    formatName,
    lang,
    lastMessages,
    onSelect,
    p.openId,
    pictures,
    salt,
    sections,
    statuses,
    t,
    tokenInfoFor,
    unread,
  ]);
  useDiagnosticsState("ui.contactsList", {
    rows: items.length,
    conversations: sections.conversations.length,
  });
  const renderItem = useCallback(
    (item: ListItem): React.ReactElement =>
      item.kind === "section"
        ? txt(item.title, { eyebrow: true, paddingTop: "$md" })
        : h(ContactListRow, item.row),
    [],
  );
  const empty = useMemo(
    () =>
      RCon.isContactsSearchExact(search)
        ? h(SearchPeer, { search })
        : h(UI.EmptyState, { title: t("noContactsYet") }),
    [search, t],
  );
  return h(
    UI.Stack,
    { flex: 1, gap: "$none", position: "relative" },
    h(TokenContactSendBanner),
    h(
      UI.Stack,
      { paddingHorizontal: "$xl", paddingTop: "$sm" },
      h(ContactsFilter, {
        alwaysOpen: p.inPane,
        options: opts,
        showGroupFilter: opts.length > 1 && showGroupFilter,
      }),
    ),
    <UI.VirtualList
      testID="contacts-list"
      data={items}
      keyOf={keyOf}
      renderItem={renderItem}
      empty={empty}
      header={LIST_HEADER}
      bottomInset={UI.floatingActionButtonClearance}
    />,
    h(UI.FloatingActionButton, {
      icon: "UserPlus",
      label: t("addContact"),
      onPress: openNewContactPage,
      testID: "contact-add-button",
      tourTarget: "contact-add-button",
    }),
  );
}
const publicTrailing = (value: string | undefined, action: N): N =>
  action
    ? h(
        UI.Row,
        { gap: "$xs", flexShrink: 1 },
        value ? cap1(value, 1) : null,
        action,
      )
    : value;
function ContactFields(p: {
  form: U.ContactFormState;
  groupNames: ReadonlyArray<string>;
  includeNpub?: boolean;
  lightningAction?: N;
  lightningPlaceholder?: string;
  lightningPublicValue?: string;
  nameAction?: N;
  namePlaceholder?: string;
  namePublicValue?: string;
  setForm: (v: U.ContactFormState) => void;
}) {
  const ref = UI.useTourTarget("contact-group");
  const { t } = RMisc.useTranslation();
  const [groupInput, setGroupInput] = useState("");
  const { form, setForm } = p;
  const allGroups = U.normalizeContactGroups([...form.groups, ...p.groupNames]);
  const addGroup = (value: string) => {
    const groups = U.normalizeContactGroups([...form.groups, value]);
    if (groups.length === form.groups.length) return;
    setForm({ ...form, groups });
    setGroupInput("");
  };
  const toggleGroup = (g: string, sel: boolean) =>
    sel
      ? setForm({ ...form, groups: form.groups.filter((x) => x !== g) })
      : addGroup(g);
  const groupChips =
    allGroups.length > 0 &&
    h(
      UI.ScrollView,
      { horizontal: true, showsHorizontalScrollIndicator: false },
      h(
        UI.Row,
        { gap: "$sm", role: "group", "aria-label": t("group") },
        ...allGroups.map((g) => {
          const selected = form.groups.includes(g);
          return h(UI.Chip, {
            key: g,
            label: g,
            selected,
            onPress: () => toggleGroup(g, selected),
          });
        }),
      ),
    );
  return col(
    "$md",
    h(UI.TextField, {
      label: t("name"),
      value: form.name,
      onChangeText: (name) => setForm({ ...form, name }),
      placeholder: p.namePlaceholder ?? t("namePlaceholder"),
      trailing: publicTrailing(p.namePublicValue, p.nameAction),
      testID: "contact-name",
    }),
    p.includeNpub &&
      h(UI.TextField, {
        label: t("npub"),
        value: form.npub,
        onChangeText: (npub) => setForm({ ...form, npub }),
        placeholder: t("npubPlaceholder"),
        autoCapitalize: "none",
        autoCorrect: false,
        testID: "contact-npub",
      }),
    h(UI.TextField, {
      label: t("lightningAddress"),
      value: form.lnAddress,
      onChangeText: (lnAddress) => setForm({ ...form, lnAddress }),
      placeholder: p.lightningPlaceholder ?? t("lightningAddressPlaceholder"),
      autoCapitalize: "none",
      autoCorrect: false,
      keyboardType: "email-address",
      trailing: publicTrailing(p.lightningPublicValue, p.lightningAction),
      testID: "contact-ln-address",
    }),
    h(
      UI.Stack,
      { gap: "$xs", ref },
      txt(t("group"), { variant: "label", color: "$colorSubtle" }),
      groupChips,
      h(UI.TextField, {
        label: t("group"),
        hideLabel: true,
        value: groupInput,
        onChangeText: (text) =>
          text.endsWith(",")
            ? addGroup(text.slice(0, -1))
            : setGroupInput(text),
        onBlur: () => addGroup(groupInput),
        onSubmitEditing: () => addGroup(groupInput),
        submitBehavior: "submit",
        placeholder: t("groupPlaceholder"),
        testID: "contact-group",
      }),
    ),
  );
}
function ContactDetail(p: {
  route: Nav.RouteOf<"contact">;
  contact: Helpe.SavedContact;
}) {
  const { t } = RMisc.useTranslation();
  const { kv } = useV(platformAtom);
  const { push } = Nav.useNavigate();
  const copyText = Helpe.useCopyText();
  const pictures = RCon.useNostrPictureByNpub();
  const statuses = RCon.useNostrStatusByNpub();
  const currenciesOf = RCon.useProxyPaymentCurrenciesOf();
  const payWithCashu = useV(SWal.payWithCashuEnabledAtom);
  const openContactPay = RCon.useOpenContactPay(
    Helpe.useContactsNavigate(p.route),
  );
  const balance = useLoadedBalance();
  const c = p.contact;
  const npub = U.normalizeNpubIdentifier(c.npub ?? "");
  const ln = (c.lnAddress ?? "").trim();
  const nip05Npub = ln ? npub : null;
  const claimedNip05 = useMemo(
    () =>
      nip05Npub ? LCon.loadCachedProfile(kv, nip05Npub)?.metadata.nip05 : null,
    [kv, nip05Npub],
  );
  const verifiedNip05 = RCon.useVerifiedNip05(nip05Npub, claimedNip05);
  const name = (c.name ?? "").trim();
  const groups = U.getContactGroups(c);
  const canMessage = Boolean(npub);
  const verified =
    Boolean(verifiedNip05) && verifiedNip05?.toLowerCase() === ln.toLowerCase();
  const canPay = ln.length > 0 || (payWithCashu && canMessage);
  const canStartPay =
    balance !== null && balance.cashuBalance > 0 && !balance.cashuIsBusy;
  const isFb = npub === U.FEEDBACK_CONTACT_NPUB;
  const status = LCon.formatDisplayGeneralStatus({
    status: npub ? (statuses[npub] ?? null) : null,
    currencies: npub ? currenciesOf(npub) : [],
    providesLabel: t("contactStatusProvides"),
  });
  const lnLbl = verified
    ? `${t("verifiedNip05")}: ${ln}`
    : t("lightningAddress");
  return h(
    UI.Stack,
    { gap: "$md", testID: "contact-detail" },
    h(
      UI.Stack,
      { alignItems: "center", gap: "$sm" },
      av(name, LCon.contactPictureUrl(npub, pictures), "lg"),
      txt(name || t("contact"), {
        variant: "display",
        textAlign: "center",
        numberOfLines: 2,
      }),
      status &&
        txt(status, {
          variant: "label",
          color: "$colorMuted",
          textAlign: "center",
        }),
      groups.length > 0 &&
        h(
          UI.Row,
          { gap: "$sm", flexWrap: "wrap", justifyContent: "center" },
          ...groups.map((g) =>
            h(UI.Pill, { key: g, label: g, tone: "neutral" }),
          ),
        ),
      ln &&
        copyBtn(
          verified ? "Check" : "Zap",
          lnLbl,
          U.formatShortLightningAddress(ln),
          () => void copyText(ln),
        ),
      npub &&
        copyBtn(
          "Copy",
          `${t("copy")} ${t("npub")}`,
          U.formatShortNpub(npub),
          () => void copyText(npub),
        ),
    ),
    (canPay || canMessage) &&
      h(
        UI.Row,
        { gap: "$sm", alignItems: "stretch", marginTop: "$sm" },
        canMessage &&
          h(UI.OptionTile, {
            flex: 1,
            icon: isFb ? "MessageCircle" : "MessageCircleMore",
            label: t(isFb ? "feedback" : "sendMessage"),
            onPress: () => push({ kind: "chat", id: c.id }),
          }),
        canPay &&
          h(UI.OptionTile, {
            flex: 1,
            icon: isFb ? "HeartHandshake" : "HandCoins",
            label: t(isFb ? "donate" : "pay"),
            backgroundColor: "$accentSoft",
            testID: "contact-pay",
            disabled: !canStartPay,
            onPress: () => openContactPay(c.id),
          }),
      ),
  );
}
function useContactRoute<K extends "contact" | "contactEdit">(
  kind: K,
  render: (route: Nav.RouteOf<K>, contact: Helpe.SavedContact) => N,
  trailingFor?: (contact: Helpe.SavedContact) => N,
) {
  const { t } = RMisc.useTranslation();
  const route = Nav.useRoute(kind);
  const contact = Helpe.useRouteContact(kind);
  if (route === null || contact._tag === "NotFound")
    return h(Redirect, { href: Nav.routePath(CONTACTS_ROUTE) });
  if (contact._tag === "Loading")
    return h(AppScreen, { route }, h(UI.LoadingState, { label: t("loading") }));
  return trailingFor
    ? h(
        AppScreen,
        { route, trailing: trailingFor(contact.value) },
        render(route, contact.value),
      )
    : render(route, contact.value);
}
export function ContactScreen() {
  const { t } = RMisc.useTranslation();
  const { push } = Nav.useNavigate();
  return useContactRoute(
    "contact",
    (route, contact) => h(ContactDetail, { route, contact }),
    (contact) =>
      ibtn(
        "Pencil",
        t("editContact"),
        () => push({ kind: "contactEdit", id: contact.id }),
        {
          testID: "contact-edit",
        },
      ),
  );
}
function ContactEditor(p: {
  route: Nav.RouteOf<"contactEdit">;
  contact: Helpe.SavedContact;
}) {
  const { t } = RMisc.useTranslation();
  const navigate = Helpe.useContactsNavigate(p.route);
  const params = RCon.useContactEditorParams({
    screen: "contactEdit",
    selectedContactId: p.contact.id,
    navigate,
  });
  RCon.useContactEditorWatchers(params);
  const editor = RCon.useContactEditor(params);
  const { form, editingId } = editor;
  const { groupNames } = useV(SCon.contactGroupsAtom);
  const blockContact = RCon.useBlockEditedContact(editingId, navigate);
  const deleteContact = RCon.useDeleteContact(navigate);
  const pubName = editor.selectedContactPublicProfile.name;
  const pubLn = editor.selectedContactPublicProfile.lnAddress;
  const restore = (field: "name" | "lnAddress") =>
    ibtn(
      "RefreshCcw",
      t("restore"),
      () => editor.resetEditedContactFieldFromNostr(field),
      { fullTouchTarget: true },
    );
  const hasNpub = Boolean(form.npub.trim());
  const nm = form.name.trim();
  const ln = form.lnAddress.trim();
  const footer = h(
    React.Fragment,
    null,
    editor.contactEditsSavable &&
      btn(t("saveChanges"), () => void editor.handleSaveContact(), {
        icon: "Save",
        loading: editor.isSavingContact,
        testID: "contact-save",
      }),
    blockContact &&
      btn(t("blockContact"), blockContact, {
        variant: "secondary",
        icon: "Ban",
        testID: "contact-block",
      }),
  );
  return h(
    AppScreen,
    {
      route: p.route,
      trailing: ibtn(
        "Trash2",
        t("deleteContact"),
        () => void deleteContact(p.contact.id),
        {
          variant: "ghost",
          testID: "contact-delete",
        },
      ),
      footer,
    },
    h(ContactFields, {
      form,
      groupNames,
      includeNpub: true,
      nameAction: hasNpub && nm ? restore("name") : null,
      namePlaceholder: pubName || t("namePlaceholder"),
      namePublicValue: pubName && nm && nm !== pubName ? pubName : "",
      lightningAction: hasNpub && ln ? restore("lnAddress") : null,
      lightningPlaceholder: pubLn || t("lightningAddressPlaceholder"),
      lightningPublicValue:
        pubLn && ln && ln.toLowerCase() !== pubLn.toLowerCase() ? pubLn : "",
      setForm: editor.setForm,
    }),
  );
}
export const ContactEditScreen = () =>
  useContactRoute("contactEdit", (route, contact) =>
    h(ContactEditor, { route, contact }),
  );
export function ContactNewScreen() {
  const { t } = RMisc.useTranslation();
  const navigate = Helpe.useContactsNavigate(NEW_ROUTE);
  const params = RCon.useContactEditorParams({
    screen: "contactNew",
    selectedContactId: null,
    navigate,
  });
  RCon.useContactEditorWatchers(params);
  const editor = RCon.useContactEditor(params);
  const {
    form,
    setForm,
    contactNewStep: step,
    setContactNewStep,
    addNewContactFromIdentifier,
  } = editor;
  const { groupNames } = useV(SCon.contactGroupsAtom);
  const openCandidate = RCon.useOpenContactCandidate(navigate);
  const search = RCon.useContactSearch({
    query: form.npub,
    searchNewContact: editor.searchNewContact,
    step,
    t,
  });
  const [rowWidth, setRowWidth] = useState<number | null>(null);
  const scan = useV(SShell.scanCommandsAtom);
  const scanTarget = UI.useTourTarget("scan-contact-button");
  const setContactScanTarget = useAtomSet(contactScanTargetAtom);
  useEffect(() => {
    setContactScanTarget({ add: addNewContactFromIdentifier });
    return () => setContactScanTarget(null);
  }, [addNewContactFromIdentifier, setContactScanTarget]);
  useEffect(() => {
    if (form.lnAddress.trim()) setContactNewStep("details");
  }, [form.lnAddress, setContactNewStep]);
  const beaconSupported = UseBe.useBeaconSupport();
  UseBe.useIdentityScan();
  const nearbyCandidates = Helpe.useNearbyCandidates(
    UseBe.useNearbyIdentities(),
    editor.searchNewContact,
  );
  const suggestedPeople = useMemo(() => {
    const seen = new Set<string>();
    const people: { badge: UI.NearbyBadge; candidate: Cand }[] = [];
    const add = (c: Cand, badge: UI.NearbyBadge) => {
      if (seen.has(c.npub)) return;
      seen.add(c.npub);
      people.push({ badge, candidate: c });
    };
    for (const c of nearbyCandidates)
      add(c, { label: t("nearby"), tone: "accent" });
    for (const s of editor.contactSuggestions)
      add(
        {
          ...s,
          isExactMatch: false,
          nip05: "",
          nip05Verified: false,
          usesLinky: true,
        },
        { label: t("contactSuggestionNew"), tone: "neutral" },
      );
    return people.slice(
      0,
      rowWidth === null ? 3 : UI.nearbyRowCapacity(rowWidth),
    );
  }, [editor.contactSuggestions, nearbyCandidates, rowWidth, t]);
  const isDetails = step === "details";
  const onPaste = () =>
    void Helpe.readClipboardText().then((q) => {
      const v = q.trim();
      if (v) {
        setForm({ ...form, npub: v });
        search.searchPasted(v);
      }
    });
  const createFromQuery = () => {
    const prefill = LCon.getContactQueryPrefill(search.searchQuery);
    setForm({
      groups: [],
      lnAddress: prefill.lnAddress,
      name: prefill.name,
      npub: "",
    });
    search.clearSearchFeedback();
    setContactNewStep("details");
  };
  const sugTitle = t("contactSuggestionsTitle");
  const sugBox =
    !search.searchQuery &&
    suggestedPeople.length > 0 &&
    h(
      UI.Stack,
      { paddingTop: "$xxl" },
      h(
        UI.Section,
        { title: sugTitle },
        h(
          UI.NearbyRow,
          { accessibilityLabel: sugTitle },
          ...suggestedPeople.map(({ badge, candidate }) => {
            const name = candName(candidate, t("contact"));
            return nearbyAv(
              candidate.npub,
              name,
              candidate.pictureUrl,
              U.firstName(name),
              badge,
              () => void editor.addNewContactFromSearchResult(candidate),
            );
          }),
        ),
      ),
    );
  const createLbl = t(
    search.queryIsLightningAddress
      ? "contactSaveLightningAddress"
      : "contactSearchCreateFromQuery",
  );
  return h(
    AppScreen,
    {
      route: NEW_ROUTE,
      onBack: isDetails ? () => setContactNewStep("search") : undefined,
      footer: isDetails
        ? btn(t("saveContact"), () => void editor.handleSaveContact(), {
            icon: "Save",
            loading: editor.isSavingContact,
            testID: "contact-save",
          })
        : undefined,
    },
    isDetails
      ? h(ContactFields, { form, groupNames, setForm })
      : h(
          UI.Stack,
          {
            gap: "$md",
            onLayout: ({ nativeEvent }) =>
              nativeEvent.layout.width > 0 &&
              setRowWidth(nativeEvent.layout.width),
          },
          txt(t("contactNewIntro"), { color: "$colorMuted" }),
          btn(t("contactLoadQr"), () => scan?.read().openScan(), {
            icon: "ScanLine",
            disabled: scan === null || editor.isSavingContact,
            ref: scanTarget,
            testID: "scan-contact-button",
          }),
          h(UI.TextField, {
            label: t("contactSearchLabel"),
            value: form.npub,
            onChangeText: (npub) => {
              search.queryTyped();
              setForm({ ...form, npub });
            },
            onSubmitEditing: () => void search.runSearch(),
            placeholder: t("contactSearchPlaceholder"),
            autoCapitalize: "none",
            autoCorrect: false,
            enterKeyHint: "search",
            testID: "contact-search-input",
            trailing: ibtn("ClipboardPaste", t("paste"), onPaste, {
              fullTouchTarget: true,
              onMouseDown: UI.keepInputFocus,
            }),
          }),
          search.canCreateContactFromSearch &&
            btn(createLbl, createFromQuery, {
              variant: "secondary",
              alignSelf: "flex-start",
              testID: "contact-create-from-query",
            }),
          search.searchResults &&
            col(
              "$xs",
              ...search.searchResults.contacts.map((c) =>
                h(CandidateRow, {
                  key: c.npub,
                  testID: "contact-new-search-result",
                  candidate: c,
                  isSavingContact: editor.isSavingContact,
                  onAdd: (f) => void editor.addNewContactFromSearchResult(f),
                  onOpen: openCandidate,
                }),
              ),
            ),
          search.searchError &&
            h(UI.Notice, { tone: "danger", title: search.searchError }),
          search.showSearchLoader &&
            h(UI.LoadingState, { label: t("contactSearching") }),
          beaconSupported && h(BeaconOffer, { context: "contacts" }),
          sugBox,
        ),
  );
}
export function BlockedScreen() {
  const { t } = RMisc.useTranslation();
  const setStatus = RMisc.useSetStatus();
  const contacts = RCon.useContacts();
  const profiles = useV(SCon.profileCacheAtom);
  const setPubkeyBlocked = RCon.useSetPubkeyBlocked();
  const blocked = useV(SCon.blockListAtom);
  const nameByNpub = new Map(
    contacts.flatMap((c) => {
      const npub = U.normalizeNpubIdentifier(c.npub ?? "");
      const name = U.getContactName(c);
      return npub && name ? [[npub, name] as const] : [];
    }),
  );
  return h(
    AppScreen,
    { route: BLOCKED_ROUTE },
    blocked.length === 0
      ? h(UI.EmptyState, {
          icon: "Ban",
          title: t("blockedEmpty"),
          description: t("blockedIntro"),
        })
      : h(
          React.Fragment,
          null,
          h(
            UI.Section,
            { grouped: true },
            ...blocked.map((pk) => {
              const npub = encodeNpub(pk);
              const meta = profiles.metadataByNpub[npub];
              const name =
                nameByNpub.get(npub) ??
                (meta ? U.getBestNostrName(meta) : null) ??
                U.formatShortNpub(npub);
              return h(UI.ListRow, {
                key: pk,
                title: name,
                leading: av(name, profiles.pictureByNpub[npub]),
                testID: `blocked-${pk}`,
                trailing: btn(
                  t("unblock"),
                  () => {
                    setPubkeyBlocked(pk, false);
                    setStatus(t("unblocked"));
                  },
                  { size: "sm", variant: "secondary" },
                ),
              });
            }),
          ),
          cap(t("blockedIntro"), { paddingHorizontal: "$md" }),
        ),
  );
}
