import * as UI from "@linky-fit/ui";
import { createElement as h, type ComponentProps } from "react";

export type BtnP = Omit<
  ComponentProps<typeof UI.Button>,
  "children" | "onPress"
>;

export const RAW = {
  autoCapitalize: "none",
  autoCorrect: false,
  spellCheck: false,
} as const;

export const cap = (
  s: string,
  p?: boolean | { readonly center?: boolean; readonly testID?: string },
) => {
  const o = typeof p === "boolean" ? { center: p } : p;
  return h(
    UI.Text,
    {
      variant: "caption",
      color: "$colorMuted",
      textAlign: o?.center ? "center" : undefined,
      testID: o?.testID,
    },
    s,
  );
};

export const muted = (s: string) => h(UI.Text, { color: "$colorMuted" }, s);

export const btn = (label: string, onPress: () => unknown, p?: BtnP) =>
  h(UI.Button, { onPress: () => void onPress(), ...p }, label);

export const sbtn = (label: string, onPress: () => unknown, p?: BtnP) =>
  btn(label, onPress, { variant: "secondary", ...p });

export const kv = (
  title: string,
  value: string,
  testID?: string,
  icon?: UI.IconName,
) => h(UI.ListRow, { key: title, title, value, testID, icon });
