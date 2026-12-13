import { type ComponentType, type ReactNode, useState } from "react";
import { View } from "react-native";
import * as U from "@linky-fit/ui";

export type Entry = ComponentType<{ mode: U.ColorMode }>;
export type BookSection = readonly [
  title: string,
  entries: Record<string, Entry>,
];

const noop = () => {};
const tones: readonly U.Tone[] = [
  "neutral",
  "accent",
  "warning",
  "danger",
  "info",
];
const opts = [
  { value: "sats", label: "Sats" },
  { value: "eur", label: "Euro" },
  { value: "usd", label: "Dollar", disabled: true },
];
const nav: readonly U.NavItem[] = [
  { value: "contacts", label: "Contacts", icon: "Users" },
  { value: "wallet", label: "Wallet", icon: "Wallet" },
];
const img =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 192 192'%3E%3Crect width='192' height='192' fill='%230f766e'/%3E%3Ccircle cx='96' cy='78' r='34' fill='%23ffffff40'/%3E%3C/svg%3E";
const cover = (
  <U.Image src={img} width="100%" height="100%" objectFit="cover" />
);
const items = Array.from({ length: 40 }, (_, i) => i);
const scales = {
  space: U.space,
  radius: U.radius,
  size: U.size,
  typography: U.typography.size,
  fontFamily: U.fontFamily,
  fontWeight: U.fontWeight,
  letterSpacing: U.letterSpacing,
  border: U.border,
  opacity: U.opacity,
  duration: U.duration,
  easing: U.easing,
  enterScale: U.enterScale,
  zIndex: U.zIndex,
  breakpoint: U.breakpoint,
  shadow: U.shadow,
};

const st =
  <T,>(init: T, render: (v: T, set: (next: T) => void) => ReactNode): Entry =>
  () => {
    const [v, set] = useState(init);
    return render(v, set);
  };
const t = (s: string) => <U.Text>{s}</U.Text>;
const row = (...c: ReactNode[]) => <U.Row flexWrap="wrap">{c}</U.Row>;
const col = (...c: ReactNode[]) => <U.Stack>{c}</U.Stack>;
const btn = (label: string, onPress: () => void) => (
  <U.Button onPress={onPress}>{label}</U.Button>
);
const lr = (title: string, onPress = noop) => (
  <U.ListRow title={title} onPress={onPress} />
);

export const tokenEntry: Entry = ({ mode }) => (
  <U.Stack gap="$lg">
    {Object.entries(U.themes).map(([name, colors]) => (
      <U.Stack key={name} gap="$xs">
        <U.Text variant="label">{name}</U.Text>
        {Object.entries(colors).map(([k, bg]) => (
          <U.Row key={k} gap="$sm">
            <View
              // eslint-disable-next-line linky-style/no-border-on-fill -- swatch edge
              style={{
                backgroundColor: bg,
                width: U.size.controlSm,
                height: U.size.icon,
                borderRadius: U.radius.sm,
                borderWidth: U.border.hairline,
                borderColor: U.themes[mode].borderColor,
              }}
            />
            <U.Text variant="caption" mono>{`${k} · ${bg}`}</U.Text>
          </U.Row>
        ))}
      </U.Stack>
    ))}
    {Object.entries(scales).map(([scale, vals]) => (
      <U.Stack key={scale} gap="$xxs">
        <U.Text variant="label">{scale}</U.Text>
        {Object.entries(vals).map(([k, v]) => (
          <U.Text key={k} variant="caption" mono>{`${k} · ${v}`}</U.Text>
        ))}
      </U.Stack>
    ))}
  </U.Stack>
);

export const sections: readonly BookSection[] = [
  [
    "Setup",
    {
      UIProvider: ({ mode }) => t(mode),
      Theme: ({ mode }) => (
        <U.Theme name={mode === "light" ? "dark" : "light"}>
          {<U.Card>{t("Nested")}</U.Card>}
        </U.Theme>
      ),
    },
  ],
  [
    "Layout and type",
    {
      Screen: () => <U.Screen>{t("Screen")}</U.Screen>,
      Stack: () => col(t("A"), t("B")),
      Row: () =>
        row(<U.Pill label="A" size="sm" />, <U.Pill label="B" size="sm" />),
      Reveal: st(true, (on, set) =>
        row(
          btn("Toggle", () => set(!on)),
          <U.Reveal shown={on} axis="x">
            {<U.Pill label="Hi" size="sm" />}
          </U.Reveal>,
        ),
      ),
      Card: () => <U.Card elevated>{t("Card")}</U.Card>,
      Section: () => (
        <U.Section grouped title="Set">
          {lr("Lang")}
        </U.Section>
      ),
      GroupedSectionRow: () => (
        <U.GroupedSectionRow title="Grp" first last>
          {lr("Item")}
        </U.GroupedSectionRow>
      ),
      Divider: () => <U.Divider />,
      Text: () =>
        row(
          <U.Text variant="caption">caption</U.Text>,
          <U.Text variant="title">title</U.Text>,
          <U.Text variant="heading">heading</U.Text>,
          <U.Text mono>mono</U.Text>,
          <U.Text eyebrow>eyebrow</U.Text>,
        ),
      TextLink: () => <U.TextLink href="https://example.com">Link</U.TextLink>,
      BulletList: () => <U.BulletList items={["Cashu", "Nostr", "Evolu"]} />,
      ScrollView: () => (
        <U.ScrollView horizontal>
          {row(...["One", "Two"].map((s) => <U.Card key={s}>{t(s)}</U.Card>))}
        </U.ScrollView>
      ),
      ScrollList: () => (
        <U.Stack height="$hero">
          {<U.ScrollList>{lr("Item")}</U.ScrollList>}
        </U.Stack>
      ),
      Image: () => (
        <U.Image src={img} width="$hero" height="$hero" borderRadius="$card" />
      ),
      Spacer: () => (
        <U.Row>
          {t("L")}
          <U.Spacer flex={1} />
          {t("R")}
        </U.Row>
      ),
      Icon: () =>
        row(
          ...Object.keys(U.icons)
            .filter((n): n is U.IconName => n in U.icons)
            .map((n) => <U.Icon key={n} name={n} tooltip={n} />),
        ),
      BrandMark: () => <U.BrandMark size="controlLg" />,
      BrandHero: () => <U.BrandHero />,
    },
  ],
  [
    "Controls",
    {
      Button: () =>
        row(
          ...(
            ["primary", "secondary", "ghost", "accent", "danger"] as const
          ).map((v) => (
            <U.Button key={v} variant={v}>
              {v}
            </U.Button>
          )),
          <U.Button size="sm" disabled>
            Off
          </U.Button>,
          <U.Button loading>Wait</U.Button>,
        ),
      FloatingActionButton: () => (
        <U.Stack height={120} borderRadius="$card" backgroundColor="$surface">
          <U.FloatingActionButton icon="UserPlus" label="Add" onPress={noop} />
        </U.Stack>
      ),
      IconButton: () =>
        row(
          <U.IconButton
            icon="Plus"
            variant="primary"
            size="sm"
            accessibilityLabel="Add"
          />,
          <U.IconButton
            icon="Send"
            variant="secondary"
            accessibilityLabel="Send"
          />,
          <U.IconButton
            icon="Trash2"
            variant="danger"
            size="lg"
            accessibilityLabel="Del"
          />,
          <U.IconButton
            icon="Bitcoin"
            indicator="warning"
            accessibilityLabel="BTC"
          />,
        ),
      OptionTile: st("a", (v, set) =>
        row(
          <U.OptionTile
            flex={1}
            label="Zap"
            icon="Zap"
            selected={v === "a"}
            onPress={() => set("a")}
          />,
          <U.OptionTile
            flex={1}
            label="Pay"
            icon="Wallet"
            selected={v === "b"}
            onPress={() => set("b")}
          />,
        ),
      ),
      Pressable: st(false, (on, set) => (
        <U.Pressable
          onPress={() => set(!on)}
          padding="$sm"
          backgroundColor="$neutralSoft"
        >
          {t(on ? "On" : "Off")}
        </U.Pressable>
      )),
      Switch: st(true, (v, set) => (
        <U.Switch accessibilityLabel="Toggle" value={v} onValueChange={set} />
      )),
      Chip: st(true, (on, set) =>
        row(
          <U.Chip label="Selected" selected={on} onPress={() => set(!on)} />,
          <U.Chip label="Remove" selected removable onPress={noop} />,
        ),
      ),
      SegmentedControl: st("sats", (v, set) => (
        <U.SegmentedControl
          accessibilityLabel="Unit"
          options={opts}
          value={v}
          onValueChange={set}
        />
      )),
      Stepper: st(2, (v, set) => (
        <U.Stepper
          accessibilityLabel="Qty"
          value={v}
          min={1}
          max={5}
          onValueChange={set}
          decreaseLabel="Less"
          increaseLabel="More"
        />
      )),
      SliderField: st(40, (v, set) => (
        <U.SliderField
          label={`Limit ${v}`}
          value={v}
          min={0}
          max={100}
          onValueChange={set}
        />
      )),
    },
  ],
  [
    "Fields",
    {
      TextField: st("Alex", (v, set) =>
        col(
          <U.TextField label="Name" value={v} onChangeText={set} hint="Hint" />,
          <U.TextField
            label="Amount"
            defaultValue="250"
            trailing="CZK"
            error="Check"
          />,
        ),
      ),
      SelectField: st("sats", (v, set) => (
        <U.SelectField
          label="Currency"
          options={opts}
          value={v}
          onValueChange={set}
        />
      )),
      DateTimeField: st("2026-12-01T09:30", (v, set) => (
        <U.DateTimeField
          label="When"
          value={v}
          onChangeText={set}
          confirmLabel="Done"
        />
      )),
      MessageInput: st("", (v, set) => (
        <U.MessageInput
          value={v}
          onChangeText={set}
          onSubmit={() => set("")}
          placeholder="Message"
          trailing={
            <U.IconButton
              icon="Send"
              size="sm"
              accessibilityLabel="Send"
              onPress={() => set("")}
            />
          }
        />
      )),
      RichTextInput: st(true, (empty, set) => (
        <U.RichTextInput
          placeholder="Rich text"
          empty={empty}
          onInput={(e) => set(!e.currentTarget.textContent)}
        />
      )),
      Form: () => (
        <U.Form onSubmit={noop}>
          {col(
            <U.TextField label="Name" defaultValue="Alex" />,
            <U.SubmitButton>Save</U.SubmitButton>,
          )}
        </U.Form>
      ),
      SubmitButton: () => (
        <U.Form onSubmit={noop}>
          {
            <U.SubmitButton variant="secondary" icon="Save">
              Submit
            </U.SubmitButton>
          }
        </U.Form>
      ),
    },
  ],
  [
    "Display",
    {
      Avatar: () =>
        row(
          <U.Avatar name="Alex Rivers" size="sm" indicator="accent" />,
          <U.Avatar name="Color" uri={img} />,
          <U.Avatar name="Fox" fallback="🦊" />,
          <U.Avatar name="Acme" icon="Building" />,
        ),
      AvatarGroup: () => (
        <U.AvatarGroup
          people={[{ name: "Alex" }, { name: "Bea", uri: img }, { name: "Cy" }]}
          max={2}
        />
      ),
      Pill: () =>
        row(
          ...tones.map((x) => <U.Pill key={x} label={x} tone={x} size="sm" />),
        ),
      RailPill: () =>
        row(
          <U.RailPill rail="cashu" label="Cashu" size="sm" />,
          <U.RailPill rail="onchain" emphasis="solid" label="On-chain" />,
        ),
      StatusDot: () =>
        row(
          ...tones.map((x) => (
            <U.StatusDot key={x} tone={x} accessibilityLabel={x} />
          )),
        ),
      CodeBlock: () => <U.CodeBlock>fictional-key-0123456789</U.CodeBlock>,
      DataTable: () => (
        <U.DataTable
          accessibilityLabel="Balances"
          fill
          columns={[
            { key: "m", label: "Mint" },
            { key: "b", label: "Balance" },
          ]}
          rows={[{ key: "a", cells: ["Mint A", "2,400 sats"] }]}
        />
      ),
      DataValue: () => (
        <U.DataValue value="fictional-event-id-0123456789" previewLength={12} />
      ),
      TimelineRow: st(false, (on, set) => (
        <U.TimelineRow
          time="10:42:07"
          channel="nostr.wire"
          tag="EVENT"
          summary="Gift wrap sent"
          selected={on}
          onPress={() => set(!on)}
        />
      )),
      Disclosure: () => (
        <U.Disclosure title="Details">{t("Revealed.")}</U.Disclosure>
      ),
    },
  ],
  [
    "Lists",
    {
      ListRow: () =>
        col(
          <U.ListRow title="Setting" icon="Bell" value="On" onPress={noop} />,
          <U.ListRow title="Remove" destructive onPress={noop} />,
        ),
      SwipeRow: () => (
        <U.SwipeRow
          swipeLeft={{
            icon: "EyeOff",
            label: "Hide",
            tone: "neutral",
            onTrigger: noop,
          }}
          swipeRight={{
            icon: "Pin",
            label: "Pin",
            tone: "accent",
            onTrigger: noop,
          }}
        >
          {lr("Swipe me")}
        </U.SwipeRow>
      ),
      ContactRow: st(false, (on, set) => (
        <U.ContactRow
          name="Alex"
          preview="Saturday."
          time="10:42"
          unread
          selected={on}
          onPress={() => set(!on)}
        />
      )),
      VirtualList: () => (
        <U.Stack height={180}>
          <U.VirtualList
            data={items}
            keyOf={String}
            renderItem={(i) => (
              <U.ContactRow name={`Contact ${i + 1}`} onPress={noop} />
            )}
          />
        </U.Stack>
      ),
    },
  ],
  [
    "Nearby",
    {
      NearbyAvatar: () => (
        <U.NearbyAvatar
          name="Alex"
          label="You"
          isSelf
          badge={{ label: "Sells BTC", tone: "info" }}
          onPress={noop}
        />
      ),
      NearbyRow: () => (
        <U.NearbyRow accessibilityLabel="Nearby">
          <U.NearbyAvatar
            name="Bea"
            label="Bea"
            imageUrl={img}
            onPress={noop}
          />
          <U.NearbyAvatar name="Cy" label="Cy" onPress={noop} />
        </U.NearbyRow>
      ),
      NearbyBanner: () => (
        <U.NearbyBanner label="Nearby, buys BTC" onPress={noop} />
      ),
    },
  ],
  [
    "Feedback",
    {
      Notice: () =>
        col(
          ...tones.map((x) => <U.Notice key={x} title={x} tone={x} />),
          <U.Notice
            solid
            title="Update"
            action={{ label: "Go", onPress: noop }}
          />,
        ),
      Toast: () => (
        <U.Toast title="Saved" actions={[{ label: "Undo", onPress: noop }]} />
      ),
      ToastStack: () => (
        <U.Stack position="relative" height="$hero">
          {<U.ToastStack>{<U.Toast title="Saved" />}</U.ToastStack>}
        </U.Stack>
      ),
      Spinner: () =>
        row(
          <U.Spinner accessibilityLabel="Sm" />,
          <U.Spinner size="lg" color="$warning" accessibilityLabel="Lg" />,
        ),
      LoadingState: () => <U.LoadingState label="Loading" />,
      StatusLine: () => <U.StatusLine busy rounded label="Syncing…" />,
      Progress: () =>
        col(
          <U.Progress value={0.4} accessibilityLabel="40%" />,
          <U.Progress
            value={2}
            max={3}
            segments={3}
            accessibilityLabel="2/3"
          />,
        ),
      EmptyState: () => (
        <U.EmptyState
          icon="Users"
          title="Empty"
          action={<U.Button size="sm">Add</U.Button>}
        />
      ),
    },
  ],
  [
    "Overlays",
    {
      Dialog: st(false, (open, set) =>
        col(
          btn("Open dialog", () => set(true)),
          <U.Dialog
            open={open}
            onOpenChange={set}
            title="Dialog"
            closeLabel="Close"
          >
            {t("Content")}
          </U.Dialog>,
        ),
      ),
      Sheet: st(false, (open, set) =>
        col(
          btn("Open sheet", () => set(true)),
          <U.Sheet open={open} onOpenChange={set} title="Sheet">
            {lr("Action", () => set(false))}
          </U.Sheet>,
        ),
      ),
      GuidedTour: st(false, (open, set) => {
        const act = { label: "Done", onPress: () => set(false) };
        return col(
          btn("Tour", () => set(true)),
          open ? (
            <U.GuidedTour
              title="Step 1"
              description="Tip"
              step={1}
              total={1}
              target={null}
              back={act}
              next={act}
              skip={act}
            />
          ) : null,
        );
      }),
      TourTargets: () => (
        <U.TourTargets>
          {<U.ListRow title="Target" tourTarget="t" onPress={noop} />}
        </U.TourTargets>
      ),
      TourTargetScope: () => (
        <U.TourTargets>
          {
            <U.TourTargetScope active>
              {<U.ListRow title="Scoped" tourTarget="s" onPress={noop} />}
            </U.TourTargetScope>
          }
        </U.TourTargets>
      ),
      PaymentBanner: () => (
        <U.Card position="relative" height="$hero" overflow="hidden">
          <U.PaymentBanner
            contained
            title="Sent"
            amount="2,100"
            unit="sat"
            avatar={{ name: "Alex", uri: img }}
            direction="out"
            onDismiss={noop}
          />
        </U.Card>
      ),
    },
  ],
  [
    "Navigation",
    {
      TopBar: () => (
        <U.TopBar
          title="Wallet"
          leading={
            <U.IconButton
              icon="ArrowLeft"
              accessibilityLabel="Back"
              onPress={noop}
            />
          }
          trailing={
            <U.IconButton
              icon="Settings"
              accessibilityLabel="Settings"
              onPress={noop}
            />
          }
        />
      ),
      TabBar: st("contacts", (v, set) => (
        <U.TabBar
          accessibilityLabel="Tabs"
          items={nav}
          value={v}
          onValueChange={set}
        />
      )),
      NavigationRail: st("contacts", (v, set) => (
        <U.NavigationRail
          accessibilityLabel="Rail"
          header={<U.Avatar name="Alex" />}
          items={nav}
          value={v}
          onValueChange={set}
        />
      )),
    },
  ],
  [
    "Payments",
    {
      Amount: () => <U.Amount value="2,400" unit="sats" caption="Balance" />,
      Keypad: st("0", (v, set) =>
        col(
          <U.Text variant="display" textAlign="center">
            {v}
          </U.Text>,
          <U.Keypad
            accessibilityLabel="Keypad"
            labels={{ clear: "Clear", decimal: ".", delete: "Delete" }}
            onKeyPress={(k) =>
              set(k === "C" ? "0" : k === "⌫" ? v.slice(0, -1) || "0" : v + k)
            }
          />,
        ),
      ),
      QRCode: () => (
        <U.QRCode
          value="https://example.com"
          accessibilityLabel="QR"
          badge="Copy"
          onPress={noop}
        />
      ),
    },
  ],
  [
    "Messaging",
    {
      MessageBubble: () =>
        col(
          <U.MessageBubble direction="incoming" time="10:40">
            Hello!
          </U.MessageBubble>,
          <U.MessageBubble
            direction="outgoing"
            plain
            time="10:42"
            seenLabel="Seen"
          >
            Hi <U.MessageLink href="https://example.com">link</U.MessageLink>
          </U.MessageBubble>,
        ),
      MessageTimeReserve: () => (
        <U.MessageBubble direction="outgoing" time="10:42" timeOverlay>
          <U.Text>
            Overlaid
            <U.MessageTimeReserve label="10:42" />
          </U.Text>
        </U.MessageBubble>
      ),
      DaySeparator: () => <U.DaySeparator label="Today" />,
      ReplyPreview: () => <U.ReplyPreview author="Alex" body="Saturday." />,
      MessageComposerFrame: st("", (v, set) => (
        <U.MessageComposerFrame
          actions={<U.Button icon="HandCoins">Pay</U.Button>}
        >
          <U.MessageInput value={v} onChangeText={set} placeholder="Message" />
        </U.MessageComposerFrame>
      )),
      ComposerMenuItem: () =>
        row(
          <U.ComposerMenuItem icon="Images" tone="info" label="Attach" />,
          <U.ComposerMenuItem icon="HandCoins" label="Pay" />,
        ),
      MessageContextMenu: () => (
        <U.MessageContextMenu
          lift={U.useMessageLift()}
          menu={null}
          closeLabel="Close"
          onClose={noop}
        >
          <U.MessageBubble direction="outgoing" time="10:42" liftKey="book">
            Hold
          </U.MessageBubble>
        </U.MessageContextMenu>
      ),
      MessageLink: () => (
        <U.MessageLink href="https://example.com">example.com</U.MessageLink>
      ),
      LinkPreview: () => (
        <U.LinkPreview
          title="Plans"
          site="example.com"
          href="https://example.com"
        />
      ),
      FileAttachment: () => (
        <U.FileAttachment name="Weekend.pdf" meta="24 KB" onPress={noop} />
      ),
      ImageAttachment: () => (
        <U.ImageAttachment
          uri={img}
          accessibilityLabel="Photo"
          errorLabel="Error"
        />
      ),
      AttachmentTray: () => (
        <U.AttachmentTray
          accessibilityLabel="Drafts"
          items={[{ id: "1", name: "Photo", previewUri: img }]}
          removeLabel={(d) => d.name}
          onRemove={noop}
        />
      ),
      EmojiCatalog: () => (
        <U.EmojiCatalog
          accessibilityLabel="Emojis"
          groups={[
            { key: "s", label: "Smileys", icon: "Smile", emojis: ["😀", "😂"] },
          ]}
          onSelect={noop}
        />
      ),
      EmojiPicker: () => (
        <U.EmojiPicker
          accessibilityLabel="React"
          emojis={["👍", "❤️", "😂"]}
          onSelect={noop}
        />
      ),
    },
  ],
  [
    "Media",
    {
      DeviceFrame: () => <U.DeviceFrame>{cover}</U.DeviceFrame>,
      MediaFrame: () => (
        <U.MediaFrame accessibilityLabel="Media">{cover}</U.MediaFrame>
      ),
      VideoEmbed: () => (
        <U.VideoEmbed
          title="Video"
          src="https://www.youtube-nocookie.com/embed/9zRPQu2SOec"
        />
      ),
      CameraPreview: () => (
        <U.MediaFrame accessibilityLabel="Camera">
          {<U.CameraPreview mirrored />}
        </U.MediaFrame>
      ),
      ImageCropPreview: st({ x: 96, y: 96 }, (c, set) => (
        <U.ImageCropPreview
          uri={img}
          accessibilityLabel="Crop"
          imageWidth={192}
          imageHeight={192}
          center={c}
          zoom={1}
          onCenterChange={set}
        />
      )),
      DocumentPages: () => (
        <U.Stack height="$qr">
          {
            <U.DocumentPages
              pages={[
                { uri: img, accessibilityLabel: "P1", width: 192, height: 192 },
              ]}
            />
          }
        </U.Stack>
      ),
    },
  ],
];
