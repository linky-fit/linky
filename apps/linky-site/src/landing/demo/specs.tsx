import * as UI from "@linky-fit/ui";
import { shadow, space, themes } from "@linky-fit/ui/tokens";
import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { useColorMode } from "../../sitePreferences";
import type { Screen } from "../copy";
import * as D from "./dsl";

const [S, R, T, B] = [UI.Stack, UI.Row, UI.Text, UI.Button];
const statusBarSvg = (ink: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="66" height="12" viewBox="0 0 66 12" fill="${ink}"><path d="M1 8h1a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H1a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1m5-2h1a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1m5-2.5h1a1 1 0 0 1 1 1V11a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1M16 1h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1m27 2h18a1.5 1.5 0 0 1 0 6H43a1.5 1.5 0 0 1 0-6M30 8.2a1.8 1.8 0 1 0 0 3.6a1.8 1.8 0 1 0 0-3.6"/><path d="M23 4.5a11 11 0 0 1 14 0M25.5 7.5a7 7 0 0 1 9 0" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round"/><rect x="41" y="1" width="22" height="10" rx="3" fill="none" stroke="${ink}" stroke-opacity=".5"/><rect x="64" y="4" width="1.5" height="4" rx=".75" fill-opacity=".5"/></svg>`)}`;

export function ScaledScreen({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const ink = themes[useColorMode()].color;
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(
      ([e]) => e && setScale(e.contentRect.width / 390),
    );
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      inert
      aria-hidden
      className="flow-fill"
      style={{ overflow: "hidden" }}
    >
      <div className="flow-stage" style={{ transform: `scale(${scale})` }}>
        {children}
        <div className="flow-status">
          <S flex={1} alignItems="center">
            <T variant="title" fontWeight="$semibold" color="$color">
              9:41
            </T>
          </S>
          <S
            width="$hero"
            height="$controlSm"
            borderRadius="$pill"
            backgroundColor="$bezel"
          />
          <R flex={1} justifyContent="center">
            <img
              src={statusBarSvg(ink)}
              width={66}
              height={12}
              alt=""
              aria-hidden
            />
          </R>
        </div>
        <S className="flow-home" backgroundColor="$colorStrong" />
      </div>
    </div>
  );
}

type Conv = [D.Person, string, string, boolean?, boolean?, string?];
const parseConvs = (raw: string): Conv[] =>
  raw
    .trim()
    .split("\n")
    .map((l) => {
      const [p = "", prev = "", time = "", f = "", tok] = l.split("|");
      return [p, prev, time, f.includes(">"), f.includes("u"), tok];
    });
const pinnedConv: Conv = [
  "Mia Novak",
  "Deal! See you Tuesday 💛",
  "06:42 PM",
  false,
  true,
  "21,000 sat",
];
const proxyConvs = parseConvs(
  "Eva Stone|Thanks for the playlist 🎶|06:12 PM|u",
);
const mainConvs = parseConvs(
  `Ben Ellis|I'll bring the board games 🎲|05:57 PM|u\nAlex Rivers|Can’t wait for the weekend!|04:12 PM|u\nSofia Lane|See you at the farmers' market 🌿|02:30 PM|>\nMom|Call me when you get home 💛|11:05 AM|\nLena Fox|Saved you a seat at the café ☕|Oct 2|>\nTomas Berg|Climbing on Thursday? 🧗|Oct 1|`,
);
const contactRow = (
  [p, prev, time, out, unread, tok]: Conv,
  tap?: D.Person,
  guide?: string,
) => {
  const ic: UI.IconName = out ? "ArrowUpRight" : "ArrowDownRight";
  const body = tok ? (
    D.tokNode(tok)
  ) : (
    <T {...D.cap} numberOfLines={1} flexShrink={1}>
      {prev}
    </T>
  );
  const preview = (
    <R gap="$xs">
      <UI.Icon name={ic} size="sm" color="$colorMuted" />
      {body}
    </R>
  );
  const row = (
    <UI.ContactRow
      name={p}
      avatarUri={D.avatarUri(p)}
      time={time}
      unread={unread}
      onPress={D.noop}
      preview={preview}
    />
  );
  return (
    <S key={p}>{D.tapWrap(p === tap, row, guide ? { guide } : undefined)}</S>
  );
};
const contactsView = (
  latest?: Conv,
  tap?: D.Person,
  tapTab?: D.Tab,
  overlay?: ReactNode,
) => {
  const secs: readonly [string, Conv[]][] = [
    ["Proxy payments", proxyConvs],
    ["Conversations", latest ? [latest, ...mainConvs] : mainConvs],
  ];
  const rows = (
    <>
      {contactRow(pinnedConv, tap, "contact-card")}
      {secs.map(([title, list]) => (
        <UI.Section key={title} title={title}>
          <S gap="$xs">{list.map((c) => contactRow(c, tap))}</S>
        </UI.Section>
      ))}
    </>
  );
  return D.pg(
    `bar Contacts | Search | ScanLine;; body xxxl | xs | rel;; slot rows;; fab UserPlus | Add contact;; tab contacts | tapTab:${tapTab ?? ""};; ---overlay;; slot overlay`,
    (k) => k === "tapTab" && Boolean(tapTab),
    undefined,
    { overlay, rows },
  );
};

const walletSpec = `bar {wallet} |  | ScanLine | {barOpts};; body none | md | between pb:xl;; col xs | center pt:xxl;; amt {balance} | {unit} | xl;; btn {history} | History | ghost | sm;; end;; row sm;; btn {receive} | ArrowDownRight | primary |  | flex;; tap(tapSend) btn {send} | ArrowUpRight | primary |  | flex;; end;; tab wallet`;
const enWallet = {
  wallet: "Wallet",
  history: "History",
  receive: "Receive",
  send: "Send",
  unit: "sat",
  barOpts: "",
};
const sendScanSpec = `body xl | md | pb:huge;; row sm;; h Send | flex;; iconbtn X | Close |  | sm;; end;; slot cam;; col sm;; li Type recipient | Keyboard;; tap(tapOnchain) li Send to on-chain wallet | Bitcoin;; tiles ClipboardPaste:Paste,BadgePlus:Issue,Images:Gallery | tapPaste:Paste;; end`;
const darkCam = (
  <UI.MediaFrame accessibilityLabel="Camera preview" fill>
    <S flex={1} backgroundColor="$bezel" />
  </UI.MediaFrame>
);
const settingsSpec = `bar Settings |  | ScanLine;; body lg;; sec General;; li Language | Languages;; li Appearance | Palette | Automatic;; li Units | Bitcoin;; tap(tapTutorial) li Tutorial | Compass;; li Feedback | MessageCircle;; li Notifications | Bell |  |  | sw:1;; li Send read receipts | CheckCheck |  |  | sw:1;; tap(tapBlocked) li Blocked | Ban;; li Tilt to show profile | Smartphone |  |  | sw:0;; end;; tab settings`;
const collabSpec = `bar Collaboration |  | ScanLine;; body lg | xl;; subtle Everyone is good at something. Bitcoin pays for all of it.;; sec  | grouped;; li Bank transfer | QrCode |  | 5 contacts pay | tone:accent;; tap(tapCash) li Cash | Banknote |  | 3 contacts exchange | tone:warning;; tap(tapTile) li Goods and services | Package |  | 3 listings | tone:info;; end;; tab collaboration`;
const txSpec = `bar Transactions | ChevronLeft | EyeOff;; body sm;; sec Scheduled;; col xs;; ?back payrow Mia Novak | Climbing | 10/03/2026, 08:00 PM | weekly | 8,000 sat | added;; payrow Mom | Pocket money | 10/04/2026, 09:00 AM | monthly | 50,000 sat;; payrow Lena Fox | Rent share | 11/01/2026, 08:00 AM | monthly | 21,000 sat;; end;; end;; sec History;; col xs;; payrow Eva Lind | Dinner 🍝 | 10/03/2026, 07:12 PM |  | 20,999 sat | inc;; payrow Sam Ortiz | Coffee next week | 10/02/2026, 10:41 AM |  | 5,000 sat;; payrow Lena Fox | Rent share | 10/01/2026, 08:00 AM | Recurring payment | 21,000 sat;; payrow Top-up via Lightning |  | 09/30/2026, 06:41 PM |  | 420,000 sat | inc;; end;; end;; fab Repeat | Set up recurring payment | tapNew&!form`;
const listingsSpec = `bar Goods and services | ChevronLeft;; body lg | xxl | rel;; muted What your contacts offer and look for.;; col sm;; h Offered;; li Eggs from the garden | Package |  | per 10 | descAv:Mia_Novak price:1,500_sat;; li Sourdough bread | Package |  | per loaf | descAv:Sofia_Lane price:~4,600_sat;; end;; col sm;; h Wanted;; li Help moving a sofa | Package |  | per job | descAv:Ben_Ellis price:20,000_sat;; end;; ?saved arrive col sm;; h Your listings;; li Bike repair | Package |  | Offering · Contacts | price:10,000_sat;; end;; fab Plus | Add a listing | tapAdd&!form`;
const shareToken =
  "cashuBo2Ftdmh0dHBzOi8vbWludC5saW5reS5maXRhdWNzYXRhdIGiYWlIAK0mjE0fWCZhcIWjYWEZEABhc3hANmMzYzA4MWRjOGMzNGU0ODYzNDNjOWMzYmFkZTFhZTEwZTJiN2Y2YWIzYjg0MTAzYzBjMWM1NDEwYTRkMmQ5ZmFjWCECTow0gckif0UwZRcjbPiDlJivyIxnA8iWm6aNncVAVdOjYWEZAgBhc3hANWRhZDY0ODgzZTE3MmE1MzkzY2EwYmZjYjNiYTBiN2M4NDI4OWU3YTRjYzI2OWVlNDlmOWJmN2RhODljNTRlMWFjWCEC__Zims446fCgyKr2YTcHBnmQlEzsvf961GgfJnIeSgWjYWEZAQBhc3hAYjk2NGVhNGQ2YWY0OTJjMzRlN2VlOTVmYWVmN2I5M2JkNDkzYzJhZmIzMTdhYTNkMWE5MmM3NTA4ZTlhNmM4MWFjWCECNu9CxF7wKs42bbGGyVxTKZJfZ42bKNfsNscAS2o-zdSjYWEYgGFzeEA0MDMxMTJlZTc2YmQ1OTI1YTQ5ODdmZjY4N2QwZTAxZTAxZTQ4M2RjZDQ3NmNiNjAxYzdkYWFkNmI1NzY5NDgxYWNYIQK4nIdwka3E4JoZqdrczaaZ5AUNvyhy3mt9DL_hRk1K6KNhYQhhc3hAYTAzMDc0NWI5ZjJhOGU5NGRiYzZmNWE0YmNjZWJkYTdiMGU0ZTU2NmM1ZGE0MTMyYjU0YWE4NWMyMjc4NDkwZGFjWCEC9H4aUNO-MaNbFgxbqX6r6ped1DMv7HXMP3fVpsOB5Nw";
const payoutAddr =
  "bc1p8wpt9v4frpf3tkn0srd97pksgsxc5hs52lafxwru9kgeephvs7rq9x8k2m";
const addrChunks = payoutAddr.match(/.{1,4}/gu)?.join(" ") ?? "";
const bankQr =
  "SPD*1.0*ACC:CZ6508000000192000145399*AM:1250.00*CC:CZK*X-VS:20261003*MSG:Climbing pass*RN:Boulder Bar";
const profileLink = "https://linky.fit/p/dave";

type PayCfg = readonly [D.Person, boolean, string, number[], string, number[]];
const mkPay = (
  p: D.Person,
  req: boolean,
  digits: string,
  s: number,
  step: number,
  note = "",
  ns = 0,
): PayCfg => [
  p,
  req,
  digits,
  D.typingTicks(digits, s, step),
  note,
  note ? D.typingTicks(note, ns) : [],
];
const payCfg = mkPay(
  "Mia Novak",
  false,
  "5000",
  800,
  350,
  "Coffee next week",
  2600,
);
const reqCfg = mkPay(
  "Alex Rivers",
  true,
  "21000",
  700,
  360,
  "Weekend in Brno",
  2950,
);
const tutCfg = mkPay("Mia Novak", false, "2100", 1250, 250);
function TypedPay({
  cfg: [person, req, digits, dt, note, nt],
  tapNote = false,
  tapSubmit = false,
}: {
  cfg: PayCfg;
  tapNote?: boolean;
  tapSubmit?: boolean;
}) {
  const n = D.useCues(dt);
  const raw = digits.slice(0, n);
  const amount = req ? raw : Number(raw).toLocaleString("en-US");
  const pad = D.amountPad(
    amount || "0",
    D.useTyped(note, nt),
    digits[n - 1],
    n,
    tapNote,
    "Clear",
    req,
  );
  return D.pg(
    `bar Pay | ChevronLeft | Settings;; body lg;; row sm;; av ${person} | md;; col xxs | flex;; row sm;; h ${person};; iconbtn ${req ? "Request" : "Bean"} | Cashu | secondary | sm | ${req ? "disabled" : ""};; end;; ${req ? "muted Ask this contact to pay the amount below." : "btn available: 409,996 sat |  | ghost | sm | start"};; end;; end;; col md | ${req ? "" : "guide:pay-step3"};; slot pad;; tap(tapSubmit) btn ${req ? "Request" : "Pay"} | ${req ? "Request" : "HandCoins"} | primary |  | disabled:zero ${req ? "" : "loading:tapSubmit"};; end`,
    (k) =>
      k === "tapSubmit"
        ? tapSubmit
        : k === "zero" && (!amount || amount === "0"),
    undefined,
    { pad },
  );
}

const payMsg = "Thank you! Coffee’s on me ☕";
const payMsgTicks = D.typingTicks(payMsg, 500);
function ChatPayFlowScreen() {
  const at = D.useFlow(
    "tapSend:2100 send:2400 tapPay:3100 pay:3400 tapNote:5700 tapSubmit:7300 sending:7600 sent:8800 dismissed:10000 closed:10400 reply:11200",
  );
  const typedMsg = D.useTyped(payMsg, payMsgTicks);
  const sent = at("sent");
  const base = `bar  | ChevronLeft | Pencil | contact:Mia_Novak;; body lg | sm;; day Today;; msg < | Dinner was great, thanks!;; msg > | So good to see you! Same place next week?;; msg < | Absolutely 😊 Here’s my half 🍝;; tok < | 21,000 sat | Dinner 🍝;; ?send arrive msg > | ${payMsg};; ?dismissed arrive tok > | 5,000 sat | Coffee next week;; ?reply arrive msg < | Deal! See you Tuesday 💛 | 06:41 PM;; composer {draft} | tapSend:tapSend tapPay:tapPay`;
  const form = (
    <TypedPay
      cfg={payCfg}
      tapNote={at("tapNote")}
      tapSubmit={at("tapSubmit")}
    />
  );
  const ov = D.payOverlay(
    at("sending") && !at("closed"),
    sent ? "Sent" : "Sending…",
    "5,000",
    "Mia Novak",
    "out",
    !sent,
    at("dismissed"),
  );
  return D.runFlowSpec(
    `${base}\n===push:pay\n@form\n===back:sent\n${base}`,
    at,
    { draft: at("send") ? "" : typedMsg },
    { form },
    ov,
  );
}

type ChatItem =
  | { day: string }
  | {
      text: string;
      outgoing?: boolean;
      time?: string;
      seen?: boolean;
      arrives?: boolean;
    };
const parseChat = (lines: string): ChatItem[] =>
  lines
    .trim()
    .split("\n")
    .map((l) => {
      if (l.startsWith("--- ")) return { day: l.slice(4) };
      const [f = "", time = "", text = ""] = l.split("|");
      return {
        text,
        ...(f.includes(">") ? { outgoing: true } : {}),
        ...(f.includes("v") ? { seen: true } : {}),
        ...(time ? { time } : {}),
      };
    });
const evaHistory = parseChat(
  `--- Yesterday\n|08:31 AM|Morning! Farmers’ market at 10? 🌿\n>||Can’t today, work 😩\n>v|08:33 AM|Bring me something good!\n|08:34 AM|Deal 🫡\n>v|07:02 PM|How was the market?\n||So good! Fresh figs and way too much bread 🥖\n|07:04 PM|And I found that lemon tart recipe 🍋\n>v|07:05 PM|Send it over 🙏\n||Even better: dinner at mine tomorrow?\n|07:07 PM|I’ll make the roast\n>||Count me in 🙌\n>v|07:08 PM|What should I bring?\n|07:09 PM|Dessert? 😄\n>v|07:09 PM|Lemon tart it is\n|07:10 PM|Perfect 💛\n--- Today\n||Oven’s warming up for the roast 🔥\n|06:12 PM|Are we still on for 7?`,
);
const benHistory = parseChat(
  `--- Today\n>v|05:20 PM|Game night at Sam’s on Saturday? 🎲\n||Yes!!\n|05:57 PM|I'll bring the board games 🎲`,
);
const evaConv: Conv = ["Eva Lind", "Are we still on for 7?", "06:12 PM"];
const [draftStart, draftEnd] = ["On my way, bringing the", " lemon tart 🍋"];
const sentLine: ChatItem = {
  text: draftStart + draftEnd,
  outgoing: true,
  time: "06:14 PM",
  arrives: true,
};
const [draftStartTicks, draftEndTicks] = [
  D.typingTicks(draftStart, 1500, 40),
  D.typingTicks(draftEnd, 5400, 40),
];
const senderOf = (it?: ChatItem) =>
  it && !("day" in it) ? Boolean(it.outgoing) : undefined;
const jumpBtn = (tapped: boolean) => (
  <S position="absolute" right="$lg" bottom={140} zIndex="$sticky">
    {D.tapWrap(
      tapped,
      <UI.IconButton
        icon="ChevronDown"
        variant="secondary"
        accessibilityLabel="Scroll to latest message"
        boxShadow={shadow.raised}
        onPress={D.noop}
      />,
    )}
  </S>
);
const jumpChat = (
  c: D.Person,
  items: readonly ChatItem[],
  draft: string,
  f = 0,
) => {
  const msgs = items.map((it, i) => {
    if ("day" in it) return <UI.DaySeparator key={it.day} label={it.day} />;
    const [p, n] = [
      senderOf(items[i - 1]) === senderOf(it),
      senderOf(items[i + 1]) === senderOf(it),
    ];
    const g = p ? (n ? "middle" : "last") : n ? "first" : "single";
    const time =
      it.time || it.seen ? (
        <R gap="$xxs" flexShrink={0}>
          {it.time ? <T {...D.cap}>{it.time}</T> : null}
          {it.seen ? (
            <UI.Icon name="CheckCheck" size="sm" color="$colorMuted" />
          ) : null}
        </R>
      ) : undefined;
    return (
      <S key={i} className={it.arrives ? "flow-arrive" : ""}>
        <UI.MessageBubble
          direction={it.outgoing ? "outgoing" : "incoming"}
          groupPosition={g}
          time={time}
        >
          {it.text}
        </UI.MessageBubble>
      </S>
    );
  });
  return D.pg(
    `bar  | ChevronLeft | Pencil | contact:${c.replace(/ /gu, "_")} tapL:back;; body lg | none | raw;; scroll end | xxs | lg | lg;; slot msgs;; end;; composer ${draft} | stacked tapSend:send;; ---overlay;; ?jump slot btn`,
    (k) => Boolean(f & ({ end: 1, jump: 2, back: 8, send: 16 }[k] ?? 0)),
    undefined,
    { msgs, btn: jumpBtn(Boolean(f & 4)) },
  );
};
function ChatJumpScreen() {
  const at = D.useFlow(
    "tapJump:900 jumped:1300 typeDraft:1500 tapBack:2700 contacts:2900 tapOther:3300 otherChat:3500 tapOtherBack:4100 contactsAgain:4300 tapReturn:4700 chatAgain:4900 typeRest:5400 tapSend:6100 sent:6300",
  );
  const typed =
    D.useTyped(draftStart, draftStartTicks) +
    D.useTyped(draftEnd, draftEndTicks);
  const draft = at("sent") ? "" : typed;
  const f0 =
    (at("tapJump") ? 5 : 0) | (!at("jumped") ? 2 : 0) | (at("tapBack") ? 8 : 0);
  return D.runFlowSpec(
    "@s0\n===back:contacts\n@c1\n===push:otherChat\n@s1\n===back:contactsAgain\n@c2\n===push:chatAgain\n@s2",
    at,
    undefined,
    {
      s0: jumpChat("Eva Lind", evaHistory, draft, f0),
      c1: contactsView(evaConv, at("tapOther") ? "Ben Ellis" : undefined),
      s1: jumpChat(
        "Ben Ellis",
        benHistory,
        "",
        1 | (at("tapOtherBack") ? 8 : 0),
      ),
      c2: contactsView(evaConv, at("tapReturn") ? "Eva Lind" : undefined),
      s2: jumpChat(
        "Eva Lind",
        at("sent") ? [...evaHistory, sentLine] : evaHistory,
        draft,
        1 | (at("tapSend") ? 16 : 0),
      ),
    },
  );
}

const quickReactions = ["❤️", "👍", "👎", "😂", "😮", "😢"];
const smileys = Array.from(
  "😀😃😄😁😆😅🤣😂🙂🙃🫠😉😊😇🥰😍🤩😘😗😚😙🥲😋😛😜🤪😝🤑🤗🤭🫢🫣🤫🤔🫡🤐🤨😐😑😶🫥😏😒🙄😬🤥😌😔😪",
);
const emojiGroups: UI.EmojiCatalogGroup[] = [
  { key: "smileys", label: "Smileys & People", icon: "Smile", emojis: smileys },
  ..."Animals & Nature:PawPrint,Food & Drink:Pizza,Activities:Volleyball,Travel & Places:Car,Objects:Lightbulb,Symbols:Hash,Flags:Flag"
    .split(",")
    .flatMap((x) => {
      const [label = "", ic] = x.split(":");
      const icon = D.iconOf(ic);
      return icon ? [{ key: label, label, icon, emojis: [] }] : [];
    }),
];
const emojiPicker = (cat = false, more = false, emo = false) => {
  const idx = cat
    ? emo
      ? smileys.indexOf("🤩")
      : -1
    : more
      ? quickReactions.length
      : -1;
  const picker = cat ? (
    <UI.EmojiCatalog
      accessibilityLabel="React"
      groups={emojiGroups}
      onSelect={D.noop}
    />
  ) : (
    <UI.EmojiPicker
      accessibilityLabel="React"
      emojis={quickReactions}
      onSelect={D.noop}
      more={{ label: "More emojis", onPress: D.noop }}
    />
  );
  const cells =
    idx >= 0
      ? Array.from({ length: idx + 1 }, (_, s) => (
          <S key={s} width="$control" height="$control">
            {s === idx ? D.tapWrap(true) : null}
          </S>
        ))
      : null;
  return (
    <S position="relative">
      {picker}
      {cells ? (
        <S className="flow-fill" gap="$sm" pointerEvents="none">
          {cat ? <S height="$controlSm" /> : null}
          <R flexWrap="wrap" gap="$xs">
            {cells}
          </R>
        </S>
      ) : null}
    </S>
  );
};

const offerContacts =
  "Alex Rivers:tapAlex,Mia Novak:tapMia,Tomas Berg:tapTomas,Eva Lind,Jan Kral,Sofia Lane"
    .split(",")
    .map((s) => s.split(":"));
const countdownTicks = Array.from({ length: 10 }, (_, i) => i * 1000);
const alexPills =
  "Offered~warning,Accepted~accent,Details_sent~info,Paid_by_bank~accent,Done~accent".split(
    ",",
  );
function ProxyOfferDetails({ at }: { at: D.At }) {
  const left = 300 - D.useCues(countdownTicks);
  const done = D.stepCount(true, at("accepted"), at("bankPaid"), at("sent"));
  const canSettle = at("bankPaid") && !at("sent");
  const alexPill =
    alexPills[
      D.stepCount(at("accepted"), at("detailsSent"), at("bankPaid"), at("sent"))
    ] ?? "Offered~warning";
  const otherPill = at("othersTaken")
    ? "Accepted_by_someone_else~neutral"
    : "Offered~warning";
  const rem = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} remaining`;
  return (
    <>
      {D.pg(
        `bar Proxy payment | X;; body lg | lg;; col sm | center;; amt 21,000 | sat | md;; progress ${done} | Proxy payment progress | Offer,Matched,Fiat payment,Bitcoin settlement;; ?!sent row xs | center;; label {rem} | bold;; btn +1 min |  | secondary | sm;; end;; ?accepted muted Alex Rivers has already accepted the offer. | center;; end;; col xs;; li Alex Rivers |  |  |  | av:Alex_Rivers pill:${alexPill} static;; li Mia Novak |  |  |  | av:Mia_Novak pill:${otherPill} static;; li Tomas Berg |  |  |  | av:Tomas_Berg pill:${otherPill} static;; end;; ?canSettle tap(tapSettle) btn Confirm settlement | Check | primary |  | loading:tapSettle;; ?!sent btn {cancelLabel} | X | secondary`,
        (k) => (k === "canSettle" ? canSettle : at(k)),
        { cancelLabel: canSettle ? "Not paid" : "Cancel offer", rem },
      )}
      {D.payOverlay(
        at("sending") && !at("closed"),
        at("sent") ? "Sent" : "Sending…",
        "21,000",
        "Alex Rivers",
        "out",
        !at("sent"),
        at("dismissed"),
      )}
    </>
  );
}

const recKeys = ["key8", "key0", "key00", "key000"];
const recAmounts = ["0", "8", "80", "800", "8,000"];
const recNoteTicks = D.typingTicks("Climbing", 5000, 90);
function RecurringListScreen() {
  const at = D.useFlow(
    "tapNew:900 form:1200 tapMia:2200 picked:2500 key8:3100 key0:3450 key00:3800 key000:4150 tapNote:4700 scroll:5900 tapWeekly:7000 tapSave:7900 back:8600",
  );
  const typed = D.useTyped("Climbing", recNoteTicks);
  const presses = recKeys.filter(at).length;
  const weekly = at("tapWeekly");
  const form = at("picked")
    ? `bar New recurring payment | ChevronLeft;; body lg | lg | raw;; scroll scroll | lg | lg;; row md | centerY;; av Mia Novak | md;; col xxs | start flex;; h Mia Novak;; btn Change recipient |  | ghost | sm;; end;; end;; slot pad;; col xs;; label How often;; seg How often | {freq} | day:Daily,week:Weekly,month:Monthly | tapWeekly&!back:week;; end;; f First payment | 10/03/2026, 08:00 PM |  | hint:{nextHint};; li Paid from |  | mint.linky.fit |  | static;; cap Any of your devices running Linky sends the payment, also in the background. You are notified a minute ahead; with the app open you see the payment go out.;; tap(tapSave&!back) btn Set up recurring payment | Repeat | primary |  | disabled:noAmt loading:tapSave;; end`
    : `bar New recurring payment | ChevronLeft;; body lg;; f Who to pay |  | Search contacts;; col xs;; people Alex Rivers,Ben Ellis,Eva Lind,Jan Kral,Lena Fox,Mia Novak,Mom,Sam Ortiz,Sofia Lane | tapMia:Mia Novak;; end`;
  const pad = D.amountPad(
    recAmounts[presses] ?? "0",
    typed,
    at("tapNote") ? undefined : "8000"[presses - 1],
    presses,
    at("tapNote") && !at("back"),
    "Clear form",
  );
  return D.runFlowSpec(
    `${txSpec}\n===push:form\n${form}\n===back:back\n${txSpec}`,
    (k) => (k === "noAmt" ? presses === 0 : at(k)),
    {
      freq: weekly ? "week" : "month",
      nextHint: `Next_payment_${weekly ? "10/10/2026" : "11/03/2026"},_08:00_PM`,
    },
    { pad },
  );
}

const wordTicks = Array.from({ length: 20 }, (_, i) => 3000 + i * 40);
function RestorePasteScreen() {
  const at = D.useFlow(
    "tapReturn:1000 restore:1300 tapPaste:2700 pasted:3000 submit:3800 scroll:3900 app:6000",
  );
  const filled = D.useCues(wordTicks);
  return D.runFlowSpec(
    `bar  |  | Languages,Monitor;; body none | huge | center between pb:huge;; col huge | center centerY flex;; brandHero;; col xs;; display Linky;; muted Start building your bitcoin network. | center;; end;; end;; col sm | stretch;; btn Create a profile;; tap(tapReturn) btn I already have a profile |  | secondary;; cap No phone number or e-mail needed. | center;; end\n===push:restore\nbar  | ChevronLeft | Settings;; body lg | lg | raw;; scroll scroll | xl | xxl;; col xs;; heading Welcome back | center;; muted Enter your 20 SLIP-39 words. You can type them manually or paste them here. | center;; end;; col sm;; tap(tapPaste) btn Paste from clipboard | ClipboardPaste | secondary;; cap Or type the words one by one. | center;; end;; col sm;; words {filled};; cap {filled}/20 words;; cap Words 3 and 4 of a Linky backup are always “academic”, so that is not a typo.;; end;; end;; col none | px:xl pt:xs pb:huge;; btn Continue |  | primary |  | disabled:lt20 loading:submit;; end\n===modal:app\n@app`,
    (k) => (k === "lt20" ? filled < 20 : at(k)),
    { filled: String(filled) },
    { app: contactsView() },
  );
}

const guideSteps = [
  ["Pay", "Open any contact.", "contact-card"],
  ["Payment", "In the conversation, tap Pay.", "chat-pay"],
  [
    "Send payment",
    "Enter an amount (using the keypad) and tap Send.",
    "pay-step3",
  ],
] as const;
function GuideOverlay({
  step,
  number,
}: {
  step: (typeof guideSteps)[number];
  number: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [placed, setPlaced] = useState<{ t: UI.TourTarget; below: boolean }>();
  useLayoutEffect(() => {
    const layer = ref.current;
    const el = layer?.offsetParent?.querySelector(`[data-guide="${step[2]}"]`);
    if (!layer || !(el instanceof HTMLElement)) return;
    let [top, left] = [-layer.offsetTop, -layer.offsetLeft];
    for (
      let n: Element | null = el;
      n instanceof HTMLElement && n !== layer.offsetParent;
      n = n.offsetParent
    )
      [top, left] = [top + n.offsetTop, left + n.offsetLeft];
    const p = space.sm;
    const [w, h] = [
      Math.min(el.offsetWidth + p * 2, layer.offsetWidth - p * 2),
      Math.min(el.offsetHeight + p * 2, layer.offsetHeight - p * 2),
    ];
    setPlaced({
      t: {
        top: Math.max(top - p, p),
        left: Math.max(left - p, p),
        width: w,
        height: h,
      },
      below: top + el.offsetHeight / 2 > layer.offsetHeight / 2,
    });
  }, [step]);
  return (
    <div ref={ref} className="guide-layer flow-fade-in">
      {placed ? (
        <>
          <div className="guide-spot" style={placed.t} />
          <div
            className="guide-card"
            style={placed.below ? { top: 48 } : { bottom: 72 }}
          >
            <UI.Card width="100%" boxShadow={shadow.floating}>
              <R justifyContent="space-between">
                <T variant="title" flex={1}>
                  {step[0]}
                </T>
                <T {...D.cap}>{number} / 4</T>
              </R>
              <T color="$colorSubtle">{step[1]}</T>
              <R flexWrap="wrap" justifyContent="flex-end" gap="$sm">
                <B variant="ghost" onPress={D.noop}>
                  Skip
                </B>
                <B variant="secondary" disabled={number <= 1} onPress={D.noop}>
                  Back
                </B>
                <B onPress={D.noop}>Next</B>
              </R>
            </UI.Card>
          </div>
        </>
      ) : null}
    </div>
  );
}

const langKeys =
  "settings general language appearance auto unit notifications receipts listings blocked tilt about tutorial feedback support whatsNew wallet history receive send".split(
    " ",
  );
const makeVars = (s: string) =>
  Object.fromEntries(s.split("|").map((v, i) => [langKeys[i] ?? "", v]));
const enVars = makeVars(
  "Settings|General|Language|Appearance|Automatic|Units|Notifications|Send read receipts|Pass contacts' listings on|Blocked|Tilt to show profile|About Linky|Tutorial|Feedback|Support Linky|What's new|Wallet|History|Receive|Send",
);
const skVars = makeVars(
  "Nastavenia|Všeobecné|Jazyk|Vzhľad|Automaticky|Jednotky|Notifikácie|Odosielať potvrdenia o prečítaní|Odovzdávať ponuky kontaktov ďalej|Blokovaní|Naklonením zobraziť profil|O aplikácii|Tutoriál|Spätná väzba|Podporiť Linky|Čo je nové|Peňaženka|História|Prijať|Odoslať",
);
const locSettingsSpec = `bar {settings} |  | ScanLine | large;; body md | xl | pb:huge;; sec {general} | grouped;; tap(tapLanguage&!languages) li {language} | Languages;; li {appearance} | Palette | {auto};; li {unit} | Bitcoin;; li {notifications} | Bell |  |  | sw:1;; li {receipts} | CheckCheck |  |  | sw:1;; li {listings} | Share2 |  |  | sw:1;; li {blocked} | Ban;; li {tilt} | Smartphone |  |  | sw:0;; end;; sec {about} | grouped;; li {tutorial} | Compass;; li {feedback} | MessageCircle;; li {support} | HeartHandshake |  |  | accent;; li {whatsNew} | Newspaper | 26.11.5;; end;; tab settings | tapWallet:wallet`;
const langListSpec = `bar {language} | ChevronLeft |  | tapL:tapBack;; body md;; sec  | grouped;; li Čeština |  |  |  | noChev;; li Deutsch |  |  |  | noChev;; li English |  |  |  | noChev sel:!slovak;; li Português (Brasil) |  |  |  | noChev;; tap(tapSlovak&!slovak) li Slovenčina |  |  |  | noChev sel:slovak;; end`;

const [titleTicks, priceTicks, unitTicks] = [
  D.typingTicks("Bike repair", 500, 60),
  D.typingTicks("10000", 1500, 180),
  D.typingTicks("per hour", 2700, 60),
];
function ListingFormScene({ tapAdd }: { tapAdd: boolean }) {
  const [title, price, unit] = [
    D.useTyped("Bike repair", titleTicks),
    D.useTyped("10000", priceTicks),
    D.useTyped("per hour", unitTicks),
  ];
  return D.pg(
    `bar Add a listing | ChevronLeft;; body lg | lg;; seg Listing | offer | offer:Offering,want:Looking for;; f Title | {title} | E.g. Eggs from the garden or Babysitting;; row sm | start;; col none | flex;; f Price | {price} | by agreement | trailing:sat;; end;; col none | flex;; f Unit | {unit} | per hour, per kg…;; end;; end;; col sm;; label Who sees it;; seg Who sees it | contacts | network:Network,contacts:Contacts,group:Group;; cap Only your contacts see it.;; end;; btn Add a photo | ImagePlus | secondary;; tap(tapAdd) btn Add | Check | primary |  | disabled:noUnit`,
    (k) => (k === "tapAdd" ? tapAdd : k === "noUnit" && !unit),
    { title, price, unit },
  );
}

const spamConv: Conv = [
  "Max Profit",
  "Last chance!!! 💰💰💰",
  "07:12 PM",
  false,
  true,
];
const reqBaseSpec = `bar  | ChevronLeft | Pencil | contact:Alex_Rivers;; body lg | sm;; day Today;; msg > | I’ve booked our train tickets 🚆;; msg < | Amazing, thanks! Send me a request for my half.;; ?sent arrive bubble >;; col sm;; row sm | between;; eyebrow Payment request;; pill {st} | {tone} | sm;; end;; amt 21,000 | sat;; cap Weekend in Brno;; end;; end;; ?paid arrive bubble <;; cap You are requesting 21,000 sat;; slot tok;; end;; ?thanks arrive msg < | Thanks for organising! 🙌 | 06:41 PM;; composer  | tapReq:tapRequest`;
const bankCam = (locked: boolean) => (
  <UI.MediaFrame accessibilityLabel="Camera preview" fill>
    <S
      className="proxy-camera"
      flex={1}
      alignItems="center"
      justifyContent="center"
      backgroundColor="$bezel"
    >
      <UI.Card
        className="proxy-handheld"
        alignItems="center"
        gap="$xs"
        padding="$md"
        backgroundColor="$qrBackground"
        boxShadow={shadow.floating}
      >
        <T variant="caption" bold color="$qrForeground">
          Boulder Bar · Invoice 118
        </T>
        <div style={{ zoom: 0.7 }}>
          <UI.QRCode value={bankQr} accessibilityLabel="Bank QR" />
        </div>
        <T variant="caption" bold color="$qrForeground">
          1,250.00 CZK
        </T>
      </UI.Card>
      <div
        key={String(locked)}
        className={`proxy-finder${locked ? " proxy-lock" : ""}`}
      >
        {locked ? null : <div className="proxy-scanline" />}
      </div>
    </S>
  </UI.MediaFrame>
);

const demoScreens: Record<Screen, ComponentType> = {
  contacts: () => contactsView(),
  wallet: () =>
    D.pg(walletSpec, undefined, { ...enWallet, balance: "409,996" }),
  "chat-jump": ChatJumpScreen,
  "chat-payment": ChatPayFlowScreen,
  "recurring-list": RecurringListScreen,
  "restore-paste": RestorePasteScreen,
  "token-share": () =>
    D.pg(
      `bar Token | ChevronLeft;; body xxxl | lg;; amt 5,000 | sat | md | Mint: mint.linky.fit;; col sm;; muted Created 10/3/2026, 6:42:36 PM;; cap Issued, waiting to be claimed. | center;; end;; qr ${shareToken};; btn Send to Contact;; btn Copy | Copy | secondary;; btn Share | Share2 | secondary`,
    ),
  "tutorial-replay": D.flow(
    "tapTutorial:700 tutorial:1000 tapShowHow:2300 contacts:2600 step1:2850 tapContact:4000 chat:4300 step2:4750 tapPay:5900 pay:6200 step3:6650",
    `${settingsSpec}\n===push:tutorial\nbar Tutorial | ChevronLeft;; body lg | lg;; muted Learn Linky step by step.;; progress 75 | Completed 6/8;; col none;; li Add contact | UserPlus |  |  | btn:Show_how~secondary static;; li Send a message | MessageCircleMore |  |  | btn:Show_how~secondary static;; li Receive bitcoin | ArrowDownRight |  |  | btn:Show_how~secondary static;; li Back up keys | ShieldCheck |  |  | btn:Show_how~secondary static;; li Pay | HandCoins |  |  | btn:Show_how~secondary~tapShowHow static;; li Register a Linky name | Zap |  |  | btn:Show_how~secondary static;; li Create a group | Users |  |  | btn:Show_how~primary static;; li Set up proxy payments | Landmark |  |  | btn:Show_how~primary static;; end\n===:contacts\n@contacts\n===push:chat\nbar  | ChevronLeft | Pencil | contact:Mia_Novak;; body lg | sm;; day Today;; msg < | Dinner was great, thanks!;; msg > | So good to see you! Same place next week?;; msg < | Absolutely 😊 Your turn to pay this time 🍝;; composer  | tapPay:tapPay\n===push:pay\n@pay`,
    (at) => {
      const step = at("step3")
        ? guideSteps[2]
        : at("step2") && !at("pay")
          ? guideSteps[1]
          : at("step1") && !at("chat")
            ? guideSteps[0]
            : undefined;
      return {
        slots: {
          contacts: contactsView(
            undefined,
            at("tapContact") ? "Mia Novak" : undefined,
          ),
          pay: <TypedPay cfg={tutCfg} />,
        },
        overlay: step ? (
          <GuideOverlay
            key={step[2]}
            step={step}
            number={guideSteps.indexOf(step) + 1}
          />
        ) : null,
      };
    },
  ),
  "chat-request": D.flow(
    "tapRequest:900 request:1200 tapNote:3900 tapSend:5300 back:5600 sent:5800 closed:6100 paid:7400 received:7900 dismissed:9400 overlayClosed:9700 thanks:10200",
    `${reqBaseSpec}\n===push:request\n@form\n===back:back\n${reqBaseSpec}`,
    (at) => ({
      vars: {
        st: at("paid") ? "Paid" : "Requested",
        tone: at("paid") ? "accent" : "warning",
      },
      slots: {
        tok: D.tokNode("21,000 sat", "Weekend in Brno"),
        form: (
          <TypedPay
            cfg={reqCfg}
            tapNote={at("tapNote")}
            tapSubmit={at("tapSend")}
          />
        ),
      },
      overlay: D.payOverlay(
        at("received") && !at("overlayClosed"),
        "Received",
        "21,000",
        "Alex Rivers",
        "in",
        false,
        at("dismissed"),
      ),
    }),
  ),
  "message-actions": D.flow(
    "holdMia:900 miaMenu:1600 tapMore:2700 catalog:3000 tapEmoji:4200 reacted:4500 holdOwn:5600 ownMenu:6300 tapDelete:7400 deleted:7700",
    `bar  | ChevronLeft | Pencil | contact:Mia_Novak;; body lg | sm;; day Today;; msg > | Free this weekend?;; tap(holdMia,hold) msg < | Picnic by the lake on Saturday? I’ll bring the guitar 🎸 |  | {react};; ?!deleted tap(holdOwn,hold) msg > | Love you too, Mom 💛;; ?deleted bubble >;; row xs | centerY;; icon Trash2 | sm;; muted Message deleted;; end;; end;; composer;; ---overlay;; ?miaMenu&!ownMenu sheet reacted;; slot miaPicker;; div;; li Reply | Reply |  |  | noChev;; li Copy | Copy |  |  | noChev;; li Delete | Trash2 |  |  | noChev;; end;; ?ownMenu sheet deleted;; slot ownPicker;; div;; li Reply | Reply |  |  | noChev;; li Edit | Pencil |  |  | noChev;; li Copy | Copy |  |  | noChev;; tap(tapDelete) li Delete | Trash2 |  |  | noChev;; end`,
    (at) => ({
      vars: { react: at("reacted") ? "🤩" : "" },
      slots: {
        miaPicker: emojiPicker(at("catalog"), at("tapMore"), at("tapEmoji")),
        ownPicker: emojiPicker(),
      },
    }),
  ),
  "onchain-send": D.flow(
    "tapSend:900 scan:1200 tapOnchain:2100 form:2400 tapAddress:3100 paste:3400 tapSubmit:4300 sent:4600 tapOpen:6400 completed:7000",
    `${walletSpec}\n===modal:scan\n${sendScanSpec}\n===push:form\nbar Send to on-chain wallet | ChevronLeft;; body lg;; subtle Arrives in your bitcoin wallet within 24 hours.;; col xs | center py:lg;; row lg | centerY;; iconbtn Minus | Lower amount | secondary;; amt 100,000 | sat | lg;; iconbtn Plus | Higher amount | secondary |  | disabled;; end;; cap + 1,000 sat fee;; end;; tap(tapAddress) f Bitcoin address to send to | {addr};; tap(tapSubmit) btn Send |  | primary |  | disabled:!paste\n===push:sent\nbar Send to on-chain wallet | ChevronLeft;; body lg | lg;; ?completed arrive notice accent | Completed | 100,000 sat was sent to your on-chain wallet.;; ?!completed notice info | On its way | Your bitcoin wallet receives 100,000 sat within 24 hours after you paid.;; sec;; li Paid |  | 101,000 sat |  | static;; end;; sec;; li You get |  | 100,000 sat |  | static;; end;; col xs | center;; cap To address:;; mono ${addrChunks};; end;; tap(tapOpen&!completed) li Open address in browser | ArrowUpRight |  |  | noChev;; ?completed arrive li View transaction in browser | ArrowUpRight |  |  | noChev`,
    (at) => ({
      vars: {
        ...enWallet,
        balance: "158,420",
        addr: at("paste") ? payoutAddr : "",
      },
      slots: { cam: darkCam },
    }),
  ),
  "lightning-confirm": D.flow(
    "tapSend:900 scan:1200 tapPaste:2200 confirm:2500 quoted:3300 tapPay:4500 sending:4800 sent:5800",
    `${walletSpec}\n===modal:scan\n${sendScanSpec}\n===:confirm\n${walletSpec};; ---overlay;; ?confirm dialog sending;; col sm | center pb:lg;; amt 15,000 | sat | md;; cap Hardware wallet order | center;; cap {fee} | bold center;; end;; col sm;; tap(tapPay) btn Pay |  | primary |  | disabled:!quoted;; btn Cancel |  | secondary;; end;; end`,
    (at) => ({
      at: (k) => (k === "tapSend" ? at("tapSend") && !at("confirm") : at(k)),
      vars: {
        ...enWallet,
        balance: at("sent") ? "143,417" : "158,420",
        fee: at("quoted")
          ? "Plus up to 150 sat in fees"
          : "Estimating the fee…",
      },
      slots: { cam: darkCam },
      overlay: D.payOverlay(
        at("sending"),
        at("sent") ? "Sent" : "Sending…",
        "15,000",
        undefined,
        "out",
        !at("sent"),
      ),
    }),
  ),
  "proxy-offer": D.flow(
    "tapScan:900 scan:1200 locked:2300 bank:2900 tapAlex:3600 tapMia:4050 tapTomas:4500 tapAsk:5200 offer:5600 accepted:6600 othersTaken:7000 detailsSent:7600 bankPaid:8600 tapSettle:9500 sending:9800 sent:11000 dismissed:12600 closed:12900",
    `bar Proxy payments | ChevronLeft | ScanLine;; body lg | xxxl;; col sm;; heading A friend pays the transfer. You pay them in bitcoin.;; muted Scan the QR code of a bank transfer. A few of your friends get the offer, the first to accept pays it from their bank, and you send them sats.;; end;; row sm;; tap(tapScan,flex) btn Scan QR | ScanLine | primary |  | col;; btn Enter manually | PencilLine | secondary |  | flex col;; end;; col sm;; h Who can pay for you;; payers;; end;; div;; col sm;; h Earn bitcoin;; li Payments in CZK |  |  |  | leadPill:CZK sw:1;; end\n===modal:scan\nbody xl | md | pb:xl;; row sm;; h Scan | flex;; iconbtn X | Close |  | sm;; end;; slot cam;; row sm;; btn Paste | ClipboardPaste | secondary |  | flex;; btn Gallery | Images | secondary |  | flex;; end\n===push:bank\nbar Bank payment | ChevronLeft | Pencil;; body lg | lg;; amt 21,000 | sat | md;; col xs;; li Recipient |  | Boulder Bar |  | static;; li Amount |  | 1,250 CZK |  | static;; li Variable symbol |  | 20261003 |  | static;; li Message |  | Climbing pass |  | static;; end;; tap(tapAsk) btn {askLabel} |  | primary |  | disabled:nonePicked loading:tapAsk;; row sm;; cap Delay between offer recipients | flex;; stepper Delay between offer recipients;; end;; slot grid\n===push:offer\n@details`,
    (at) => {
      const picked = offerContacts.filter(([, t]) => t && at(t));
      const n = picked.length;
      const grid = (
        <R gap="$xs" flexWrap="wrap" alignItems="stretch">
          {offerContacts.map(([p = "", t]) => {
            const ord = picked.findIndex(([x]) => x === p);
            const tile = (
              <UI.OptionTile
                label={ord >= 0 ? `${ord + 1}. ${p}` : p}
                selected={ord >= 0}
                onPress={D.noop}
                flexGrow={1}
                leading={D.av(p, "sm")}
              />
            );
            return (
              <S key={p} flex={1} minWidth="$hero">
                {D.tapWrap(Boolean(t && at(t)), tile, { flex: 1 })}
              </S>
            );
          })}
        </R>
      );
      return {
        at: (k) => (k === "nonePicked" ? n === 0 : at(k)),
        vars: {
          askLabel: !n
            ? "No contact to offer this to"
            : n === 1
              ? "Ask 1 contact to pay"
              : `Ask ${n} contacts to pay`,
        },
        slots: {
          details: <ProxyOfferDetails at={at} />,
          cam: bankCam(at("locked")),
          grid,
        },
      };
    },
  ),
  "profile-share": D.flow(
    "tapShare:1400 sheet:1700 tapSignal:3300 signal:3600 tapSend:5200 sent:5500",
    `bar Profile | Pencil | ScanLine;; body lg | sm | center;; av Dave | lg;; display Dave;; qr ${profileLink} | Copy;; tap(tapShare) btn Share profile | Share2 | secondary | sm;; btn dave@linky.fit | Copy | ghost | sm;; muted Climbing on Thursdays 🧗 | center;; tab profile;; ---overlay;; ?sheet sheet;; row md | centerY;; av Dave | md;; col xxs | flex;; label Dave on Linky | bold;; cap linky.fit/p/dave;; end;; iconbtn X | Close |  | sm;; end;; div;; apps tapSignal;; col xs;; li Copy | Copy |  |  | noChev static;; li Show QR code | QrCode |  |  | noChev static;; end;; end\n===push:signal\nbar  | ChevronLeft |  | contact:Mia_Novak signal;; body lg | sm | pb:xxl;; col sm | flex;; day Today;; msg < | Climbing on Thursday? 🧗;; msg > | Sure! Add me on Linky, it’s easier;; ?sent arrive bubble >;; preview;; label ${profileLink} | accent;; end;; end;; ?!sent arrive preview;; row sm | centerY;; col none | flex;; f Signal message | {draft} | Signal message | hide;; end;; tap(tapSend) iconbtn Send | Send | {sendVar};; end`,
    (at) => ({
      vars: {
        draft: at("sent") ? "" : profileLink,
        sendVar: at("sent") ? "secondary" : "primary",
      },
    }),
  ),
  "profile-open": D.flow(
    "tapPreview:1500 page:1800 tapOpen:4300 linky:4600 tapSend:6400 sent:6700 reply:8000",
    `bar  | ChevronLeft |  | contact:Dave signal;; body lg | sm | pb:xxl;; col sm | flex;; day Today;; msg > | Climbing on Thursday? 🧗;; msg < | Sure! Add me on Linky, it’s easier;; tap(tapPreview) bubble <;; preview;; label ${profileLink} | accent;; end;; end;; row sm | centerY;; col none | flex;; f Signal message |  | Signal message | hide;; end;; iconbtn Send | Send | secondary;; end\n===push:page\nbody sm | lg | center;; row xs | center;; icon Lock | sm;; label linky.fit/p/dave;; end;; row sm | centerY;; brandMark;; h Linky | bold;; end;; col md | center pt:lg;; av Dave | lg;; col xs | center;; display Dave;; row xs;; icon Zap | sm;; muted dave@linky.fit;; end;; end;; h Climbing on Thursdays 🧗 | center;; row sm | center;; muted Provides;; pill CZK | accent | sm;; pill EUR | accent | sm;; end;; end;; muted Builder. Pays for lunch in sats. | center;; tap(tapOpen,stretch) btn Open in Linky | MessageCircle\n===push:linky\nbar  | ChevronLeft | Pencil | contact:Dave;; body lg | sm;; day Today;; ?sent arrive msg > | Hi 👋 | 06:42 PM;; ?reply arrive msg < | Hey Mia! See you Thursday 🧗 | 06:42 PM;; composer {draft} | tapSend:tapSend`,
    (at) => ({ vars: { draft: at("sent") ? "" : "Hi 👋" } }),
  ),
  "contact-block": D.flow(
    "tapContact:900 chat:1200 tapEdit:2400 edit:2700 tapDelete:3900 deleted:4200 tapBlock:5500 blocked:5800 tapSettings:7000 settings:7300 tapBlocked:8300 blockedList:8600",
    `@c0\n===push:chat\nbar  | ChevronLeft | Pencil | contact:Max_Profit tapR:tapEdit;; body lg | sm;; day Today;; msg < | 🚀 Turn 10,000 sat into 1 BTC in 24 hours!;; msg < | Only 3 spots left. Reply YES;; msg < | Last chance!!! 💰💰💰;; composer\n===push:edit\nbar Edit contact | ChevronLeft | Trash2 | tapR:tapDelete;; body xxl;; card lg;; col md;; f Name |  | Max Profit;; f Identifier | npub1rvf6u32av7l40y4kd2ht7q3wqeguzqluw6p52ex85h09d4pq49gq4c93hw;; f Lightning address |  | max@sats-x100.com;; f Group |  | e.g. Friends;; end;; row sm;; btn Block | Ban | secondary;; end;; end\n===back:deleted\n@c1\n===:settings\n${settingsSpec}\n===push:blockedList\nbar Blocked | ChevronLeft;; body lg | lg;; muted Messages from blocked people don't reach you on any of your devices. Unblocking lets new messages through; earlier ones don't come back.;; li Max Profit |  |  |  | av:Max_Profit btn:Unblock~secondary static`,
    (at) => ({
      slots: {
        c0: contactsView(spamConv, at("tapContact") ? "Max Profit" : undefined),
        c1: contactsView(
          undefined,
          undefined,
          at("tapSettings") ? "settings" : undefined,
          at("blocked")
            ? D.tappedToast("b", "Contact blocked.", ["Undo"])
            : D.tappedToast(
                "d",
                "Contact deleted.",
                ["Undo", "Block"],
                at("tapBlock"),
              ),
        ),
      },
    }),
  ),
  "slovak-language": D.flow(
    "tapLanguage:900 languages:1200 tapSlovak:2300 slovak:2600 tapBack:3700 settings:4000 tapWallet:5100 wallet:5400",
    `${locSettingsSpec}\n===push:languages\n${langListSpec}\n===:slovak\n${langListSpec}\n===back:settings\n${locSettingsSpec}\n===:wallet\n${walletSpec}`,
    (at) => ({
      vars: {
        ...(at("slovak") ? skVars : enVars),
        balance: "~1\u00A0284",
        unit: "EUR",
        barOpts: "large",
      },
    }),
  ),
  "cash-intent": D.flow(
    "tapTab:900 hub:1200 tapCash:2300 cash:2600 tapWant:3900 want:4100",
    `@c0\n===:hub\n${collabSpec}\n===push:cash\nbar Cash | ChevronLeft;; body lg | xxxl;; muted Bitcoin is best exchanged directly with friends.;; col sm;; seg Cash | {choice} | offer:I have cash,none:Neither,want:I need cash | tapWant:want;; cap {hint};; end;; col sm;; h Offer cash;; li Tomas Berg |  |  |  | av:Tomas_Berg avSz:md;; li Lena Fox |  |  |  | av:Lena_Fox avSz:md;; end;; col sm;; h Look for cash;; li Sofia Lane |  |  |  | av:Sofia_Lane avSz:md;; end;; col sm;; h Nearby;; li Beacon | Radio |  | Broadcasting to 12 contacts | sw:1;; end`,
    (at) => ({
      vars: {
        choice: at("want") ? "want" : "none",
        hint: at("want")
          ? "Contacts see that you look for cash in exchange for bitcoin."
          : "You show nothing to your contacts for now.",
      },
      slots: {
        c0: contactsView(
          undefined,
          undefined,
          at("tapTab") ? "collaboration" : undefined,
        ),
      },
    }),
  ),
  listings: D.flow(
    "tapTile:900 listings:1200 tapAdd:2500 form:2800 tapSave:6600 saved:6900",
    `${collabSpec}\n===push:listings\n${listingsSpec}\n===push:form\n@form\n===back:saved\n${listingsSpec}`,
    (at) => ({ slots: { form: <ListingFormScene tapAdd={at("tapSave")} /> } }),
  ),
};

export function DemoScreen({
  screen,
  active = true,
}: {
  screen: Screen;
  active?: boolean;
}) {
  const { ref, inView } = D.useInView();
  const playing = active && inView;
  const [run, setRun] = useState({ playing, count: 0 });
  if (run.playing !== playing)
    setRun({ playing, count: run.count + (playing ? 1 : 0) });
  const Demo = demoScreens[screen];
  return (
    <div ref={ref} className="demo-screen">
      <S flex={1} gap="$none" paddingTop="$huge" backgroundColor="$background">
        <Demo key={run.count} />
      </S>
    </div>
  );
}
