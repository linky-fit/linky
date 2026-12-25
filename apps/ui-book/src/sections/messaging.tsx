import { useRef, useState } from "react";
import { Platform } from "react-native";
import * as UI from "@linky-fit/ui";
import type { Section } from "../section";
import { sampleImage } from "../sample-image";

const sampleEmojiNames: Record<string, string> = {
  "😀": "grinning face",
  "😂": "face with tears of joy",
  "😍": "smiling face with heart-eyes",
  "🍕": "pizza",
  "☕": "hot beverage coffee",
  "🏁": "chequered flag",
  "🇨🇿": "flag czechia",
};

const sampleDrafts: UI.AttachmentDraft[] = [
  { id: "photo", name: "Color study", previewUri: sampleImage },
  { id: "pdf", name: "Weekend.pdf" },
];

export const messaging: Section = {
  title: "Messaging",
  entries: {
    MessageBubble: () => {
      const [replies, setReplies] = useState(0);
      return (
        <UI.Stack>
          <UI.MessageBubble direction="incoming" time="10:40">
            See you on Saturday.
          </UI.MessageBubble>
          <UI.MessageBubble direction="outgoing" groupPosition="first">
            Sounds good!
          </UI.MessageBubble>
          <UI.MessageBubble
            direction="outgoing"
            groupPosition="last"
            time="10:42"
          >
            I'll bring the cake.
          </UI.MessageBubble>
          <UI.MessageBubble
            direction="outgoing"
            pending
            time="10:42 · Sending"
            timeTone="warning"
          >
            Sending…
          </UI.MessageBubble>
          <UI.MessageBubble
            direction="outgoing"
            plain
            time="10:43 · Edited"
            seenLabel="Seen"
            textLabel="Plain text with a link to example.com, seen"
          >
            Plain text with a link to{" "}
            <UI.MessageLink href="https://example.com">
              example.com
            </UI.MessageLink>
            , seen
          </UI.MessageBubble>
          <UI.MessageBubble
            direction="incoming"
            time="10:43"
            footer={<UI.Pill label="👍 1" size="sm" tone="neutral" />}
            accessory={
              <UI.IconButton
                icon="Ellipsis"
                size="sm"
                accessibilityLabel="Message actions"
                onPress={() => {}}
              />
            }
          >
            With a reaction and an actions button
          </UI.MessageBubble>
          <UI.MessageBubble
            direction="incoming"
            time={replies === 0 ? undefined : `Replied ${replies}×`}
            onSwipeReply={() => setReplies((count) => count + 1)}
          >
            Swipe me right on native to reply
          </UI.MessageBubble>
        </UI.Stack>
      );
    },
    MessageTimeReserve: () => (
      <UI.MessageBubble direction="outgoing" time="10:42" timeOverlay>
        <UI.Text userSelect="text">
          Inline text with an overlaid timestamp that never wraps outside the
          bubble.
          <UI.MessageTimeReserve label="10:42" />
        </UI.Text>
      </UI.MessageBubble>
    ),
    CashuTokenPill: () => (
      <UI.MessageBubble direction="incoming" time="10:44" timeBelow>
        <UI.Text userSelect="text">
          Here you go{" "}
          <UI.CashuTokenPill
            label="2 100 sat"
            mintIcon={{ url: null, host: "mint.example", failed: false }}
          />{" "}
          for lunch
        </UI.Text>
      </UI.MessageBubble>
    ),
    CashuTokenAmount: () => (
      <UI.MessageBubble direction="outgoing" time="10:45">
        <UI.CashuTokenAmount
          label="21 000 sat"
          hint="Claimed"
          mintIcon={{ url: null, host: "mint.example", failed: false }}
        />
      </UI.MessageBubble>
    ),
    DaySeparator: () => <UI.DaySeparator label="Today" />,
    ReplyPreview: () => (
      <UI.ReplyPreview author="Alex Rivers" body="See you on Saturday." />
    ),
    MessageComposerFrame: () => {
      const [message, setMessage] = useState("");
      const [sent, setSent] = useState("");
      const [menuOpen, setMenuOpen] = useState(false);
      const editor = useRef<HTMLDivElement>(null);
      const drafting = message.trim() !== "";
      if (menuOpen && !drafting) setMenuOpen(false);
      return (
        <UI.Stack>
          <UI.MessageComposerFrame
            header={
              <UI.Text variant="caption">Type to move Pay behind the +</UI.Text>
            }
            actionsShown={!drafting}
            actions={
              <UI.Button icon="HandCoins" borderRadius="$pill">
                Pay
              </UI.Button>
            }
            menu={
              drafting
                ? {
                    label: "More actions",
                    open: menuOpen,
                    onOpenChange: setMenuOpen,
                    items: (
                      <>
                        <UI.ComposerMenuItem
                          icon="Images"
                          tone="info"
                          label="Attach"
                        />
                        <UI.ComposerMenuItem icon="HandCoins" label="Pay" />
                      </>
                    ),
                  }
                : undefined
            }
          >
            <UI.RichTextInput
              ref={editor}
              placeholder="Write a message"
              empty={message === ""}
              onInput={(event) =>
                setMessage(event.currentTarget.textContent ?? "")
              }
              trailing={
                <UI.IconButton
                  icon="Send"
                  variant="primary"
                  size="sm"
                  fullTouchTarget
                  accessibilityLabel="Send example message"
                  disabled={message.trim() === ""}
                  onPress={() => {
                    setSent(message);
                    setMessage("");
                    if (editor.current) editor.current.textContent = "";
                  }}
                />
              }
            />
          </UI.MessageComposerFrame>
          {sent ? (
            <UI.Text variant="caption">Sent locally: {sent}</UI.Text>
          ) : null}
        </UI.Stack>
      );
    },
    ComposerMenuItem: () => (
      <UI.Row gap="$sm">
        <UI.ComposerMenuItem icon="Images" tone="info" label="Attach" />
        <UI.ComposerMenuItem icon="Request" tone="neutral" label="Request" />
        <UI.ComposerMenuItem icon="HandCoins" label="Pay" disabled />
      </UI.Row>
    ),
    MessageContextMenu: () => {
      const lift = UI.useMessageLift();
      const [open, setOpen] = useState(false);
      const [reaction, setReaction] = useState<string>();
      const message = (onLongPress?: () => void) => (
        <UI.MessageBubble
          direction="outgoing"
          time="10:42"
          footer={reaction ? <UI.Pill label={reaction} size="sm" /> : null}
          liftKey="book"
          onLongPress={onLongPress}
        >
          {Platform.OS === "web"
            ? "Hold me on a phone to lift me"
            : "Hold me, then slide to a reaction or an action"}
        </UI.MessageBubble>
      );
      return (
        <UI.Stack height={360}>
          <UI.MessageContextMenu
            lift={lift}
            menu={
              open
                ? {
                    liftKey: "book",
                    side: "end",
                    preview: message(),
                    reactions: {
                      label: "React",
                      emojis: ["❤️", "👍", "😂"],
                      selected: reaction ? [reaction] : [],
                      onSelect: setReaction,
                    },
                    actions: [
                      { icon: "Reply", label: "Reply", onPress: () => {} },
                      { icon: "Copy", label: "Copy", onPress: () => {} },
                      {
                        icon: "Trash2",
                        label: "Delete",
                        destructive: true,
                        onPress: () => setReaction(undefined),
                      },
                    ],
                  }
                : null
            }
            closeLabel="Close"
            onClose={() => setOpen(false)}
          >
            <UI.Stack flex={1} justifyContent="center">
              {message(Platform.OS === "web" ? undefined : () => setOpen(true))}
            </UI.Stack>
          </UI.MessageContextMenu>
        </UI.Stack>
      );
    },
    MessageLink: () => (
      <UI.MessageLink href="https://example.com">example.com</UI.MessageLink>
    ),
    LinkPreview: () => (
      <UI.LinkPreview
        title="Weekend plans"
        site="example.com"
        description="A fictional link preview."
        href="https://example.com"
        imageUri={sampleImage}
        faviconUri={sampleImage}
      />
    ),
    FileAttachment: () => (
      <UI.FileAttachment
        name="Weekend.pdf"
        meta="PDF · 24 KB"
        onPress={() => {}}
      />
    ),
    ImageAttachment: () => (
      <UI.ImageAttachment
        uri={sampleImage}
        accessibilityLabel="Attached color study"
        errorLabel="Image unavailable"
        onPress={() => {}}
      />
    ),
    AttachmentTray: () => {
      const [drafts, setDrafts] = useState(sampleDrafts);
      return (
        <UI.Stack>
          <UI.AttachmentTray
            accessibilityLabel="Draft attachments"
            items={drafts}
            removeLabel={(item) => `Remove ${item.name}`}
            onRemove={(id) =>
              setDrafts((current) => current.filter((item) => item.id !== id))
            }
            add={{
              label: "Reset example attachments",
              onPress: () => setDrafts(sampleDrafts),
            }}
          />
          <UI.Text variant="caption">{drafts.length} attachments</UI.Text>
        </UI.Stack>
      );
    },
    EmojiCatalog: () => {
      const [emoji, setEmoji] = useState("🎉");
      return (
        <UI.Stack>
          <UI.EmojiCatalog
            accessibilityLabel="Example emojis"
            groups={[
              {
                key: "smileys",
                label: "Smileys",
                icon: "Smile",
                emojis: ["😀", "😂", "😍", "🤔", "😢", "😡"],
              },
              {
                key: "food",
                label: "Food",
                icon: "Pizza",
                emojis: ["🍕", "🍔", "🍣", "🍩", "☕"],
              },
              {
                key: "flags",
                label: "Flags",
                icon: "Flag",
                emojis: ["🏁", "🇨🇿", "🇩🇪", "🇧🇷"],
              },
            ]}
            onSelect={setEmoji}
            search={{
              label: "Search emoji",
              clearLabel: "Clear",
              emptyLabel: "No emoji found",
              results: (query) =>
                Object.entries(sampleEmojiNames)
                  .filter(([, name]) => name.includes(query.toLowerCase()))
                  .map(([emoji]) => emoji),
            }}
          />
          <UI.Text variant="caption">Selected: {emoji}</UI.Text>
        </UI.Stack>
      );
    },
    EmojiPicker: () => {
      const [emoji, setEmoji] = useState("👍");
      const [expanded, setExpanded] = useState(false);
      return (
        <UI.Stack>
          <UI.EmojiPicker
            accessibilityLabel="Example reactions"
            emojis={
              expanded
                ? ["👍", "❤️", "😂", "⚡", "🎉", "🔥", "😮", "😢"]
                : ["👍", "❤️", "😂", "⚡"]
            }
            onSelect={setEmoji}
            {...(expanded
              ? {}
              : {
                  more: {
                    label: "More emojis",
                    onPress: () => setExpanded(true),
                  },
                })}
          />
          <UI.Text variant="caption">Selected: {emoji}</UI.Text>
        </UI.Stack>
      );
    },
  },
};
