import { useState } from "react";
import * as UI from "@linky-fit/ui";
import type { Section } from "../section";
import { sampleImage } from "../sample-image";

export const layout: Section = {
  title: "Layout and type",
  entries: {
    Screen: () => (
      <UI.Screen>
        <UI.Text>Page gutter and background</UI.Text>
      </UI.Screen>
    ),
    Stack: () => (
      <UI.Stack>
        <UI.Text>First</UI.Text>
        <UI.Text>Second</UI.Text>
      </UI.Stack>
    ),
    Row: () => (
      <UI.Row>
        <UI.Pill label="First" size="sm" />
        <UI.Pill label="Second" size="sm" />
      </UI.Row>
    ),
    Reveal: () => {
      const [shown, setShown] = useState(true);
      return (
        <UI.Stack>
          <UI.Button variant="secondary" onPress={() => setShown(!shown)}>
            {shown ? "Hide" : "Show"}
          </UI.Button>
          <UI.Row gap="$none">
            <UI.Reveal shown={shown} axis="x">
              <UI.Pill label="Revealed" size="sm" />
            </UI.Reveal>
            <UI.Pill label="Slides along" size="sm" />
          </UI.Row>
        </UI.Stack>
      );
    },
    Card: () => (
      <UI.Stack>
        <UI.Card>
          <UI.Text>Default card</UI.Text>
        </UI.Card>
        <UI.Card elevated>
          <UI.Text>Elevated card</UI.Text>
        </UI.Card>
      </UI.Stack>
    ),
    Section: () => (
      <UI.Stack>
        <UI.Section title="A section">
          <UI.Text>Related content</UI.Text>
        </UI.Section>
        <UI.Section grouped title="A grouped section">
          <UI.ListRow icon="Languages" title="Language" onPress={() => {}} />
          <UI.ListRow icon="Palette" title="Appearance" onPress={() => {}} />
        </UI.Section>
      </UI.Stack>
    ),
    GroupedSectionRow: () => (
      <UI.Stack gap="$none">
        {["Language", "Appearance", "Currency"].map((title, index, rows) => (
          <UI.GroupedSectionRow
            key={title}
            title={index === 0 ? "Rows rendered one by one" : undefined}
            first={index === 0}
            last={index === rows.length - 1}
          >
            <UI.ListRow title={title} onPress={() => {}} />
          </UI.GroupedSectionRow>
        ))}
      </UI.Stack>
    ),
    Divider: () => (
      <UI.Stack>
        <UI.Text>Above</UI.Text>
        <UI.Divider />
        <UI.Text>Below</UI.Text>
      </UI.Stack>
    ),
    Text: () => (
      <UI.Stack>
        {(
          [
            "caption",
            "label",
            "body",
            "title",
            "heading",
            "display",
            "amount",
          ] satisfies UI.TextVariant[]
        ).map((variant) => (
          <UI.Text key={variant} variant={variant}>
            {variant}
          </UI.Text>
        ))}
        <UI.Text bold>Bold</UI.Text>
        <UI.Text mono>Monospace</UI.Text>
        <UI.Text eyebrow>Eyebrow</UI.Text>
      </UI.Stack>
    ),
    TextLink: () => (
      <UI.Text>
        Read the{" "}
        <UI.TextLink href="https://example.com/notes">
          release notes
        </UI.TextLink>{" "}
        before updating.
      </UI.Text>
    ),
    BulletList: () => (
      <UI.BulletList
        items={[
          "Cashu for bitcoin",
          "Nostr for messages",
          <>
            <UI.Text bold>Evolu</UI.Text> for data
          </>,
        ]}
      />
    ),
    ScrollView: () => (
      <UI.ScrollView horizontal>
        <UI.Row>
          {["One", "Two", "Three", "Four", "Five", "Six"].map((label) => (
            <UI.Card key={label}>
              <UI.Text>{label}</UI.Text>
            </UI.Card>
          ))}
        </UI.Row>
      </UI.ScrollView>
    ),
    ScrollList: () => (
      <UI.Stack height="$column">
        <UI.ScrollList>
          {["Relays", "Mints", "Contacts", "Backup", "Language", "About"].map(
            (title) => (
              <UI.ListRow key={title} title={title} onPress={() => {}} />
            ),
          )}
        </UI.ScrollList>
      </UI.Stack>
    ),
    Image: () => (
      <UI.Image
        src={sampleImage}
        width="$hero"
        height="$hero"
        borderRadius="$card"
        aria-label="Color study"
      />
    ),
    Spacer: () => (
      <UI.Row>
        <UI.Text>Start</UI.Text>
        <UI.Spacer flex={1} />
        <UI.Text>End</UI.Text>
      </UI.Row>
    ),
    Icon: () => (
      <UI.Stack gap="$lg">
        <UI.Row flexWrap="wrap">
          {(["sm", "md", "lg", "xl"] satisfies UI.IconSize[]).map((size) => (
            <UI.Stack key={size} gap="$xs" alignItems="center">
              <UI.Icon name="Send" size={size} />
              <UI.Text variant="caption">{size}</UI.Text>
            </UI.Stack>
          ))}
          <UI.Stack gap="$xs" alignItems="center">
            <UI.Icon
              name="Bitcoin"
              color="$onchainText"
              tooltip="Hover for a tooltip"
            />
            <UI.Text variant="caption">tooltip</UI.Text>
          </UI.Stack>
        </UI.Row>
        <UI.Row flexWrap="wrap" gap="$md">
          {Object.keys(UI.icons)
            .filter((name): name is UI.IconName => name in UI.icons)
            .map((name) => (
              <UI.Stack key={name} gap="$xs" alignItems="center">
                <UI.Icon name={name} />
                <UI.Text variant="caption" color="$colorMuted">
                  {name}
                </UI.Text>
              </UI.Stack>
            ))}
        </UI.Row>
      </UI.Stack>
    ),
    BrandMark: () => (
      <UI.Row>
        <UI.BrandMark size="controlLg" />
        <UI.BrandMark />
      </UI.Row>
    ),
    BrandHero: () => (
      <UI.Stack paddingVertical="$huge">
        <UI.BrandHero />
      </UI.Stack>
    ),
  },
};
