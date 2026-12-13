import type { ContactId } from "@linky-fit/linksync";
import type { WriteOutcome } from "@linky-fit/linky-core/lib/storeWrite";
import { useLinkyContact } from "@linky-fit/linky-core/react/contacts/useLinkyContact";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import * as UI from "@linky-fit/ui";
import { Redirect } from "expo-router";
import {
  createElement as h,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { AppScreen } from "../navigation/AppScreen";
import { useRoute, useRouteItem } from "../navigation/navigate";
import { routePath, upOf, type Route } from "../navigation/routes";

export * as LReact from "@linky-fit/linkstr-react";
export { usePushToast } from "@linky-fit/linky-core/react/shell";
export { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
export { platformAtom } from "@linky-fit/linky-core/state/platform";
export * as UI from "@linky-fit/ui";
export { AppScreen } from "../navigation/AppScreen";
export { useNavigate } from "../navigation/navigate";

export const dot = (
  tone: ComponentProps<typeof UI.StatusDot>["tone"],
  label: string,
) => h(UI.StatusDot, { tone, accessibilityLabel: label });
export const sw = (
  label: string,
  value: boolean,
  onValueChange: (v: boolean) => void,
  disabled?: boolean,
) =>
  h(UI.Switch, {
    accessibilityLabel: label,
    value,
    onValueChange,
    ...(disabled ? { disabled } : {}),
  });
export const addBtn = (label: string, testID: string, onPress: () => void) =>
  h(UI.IconButton, {
    icon: "Plus",
    size: "sm",
    variant: "ghost",
    accessibilityLabel: label,
    testID,
    onPress,
  });

export const useSyncedValue = <A>(
  stored: A | undefined,
  write: (v: A) => Promise<WriteOutcome>,
): readonly [A | undefined, (v: A) => void] => {
  const toast = usePushToast();
  const [pend, setPend] = useState<{ readonly v: A } | null>(null);
  const set = useCallback(
    (v: A) => {
      const c = { v };
      setPend(c);
      void write(v).then((r) => {
        setPend((cur) => (cur === c ? null : cur));
        if (!r.ok) toast(r.error);
      });
    },
    [toast, write],
  );
  return [stored === undefined ? undefined : (pend?.v ?? stored), set];
};

export const useEnsureLinkyContact = (onReady: (id: ContactId) => void) => {
  const linky = useLinkyContact();
  const [pend, setPend] = useState<ContactId | null>(null);
  const refs = useRef<{ cb: (id: ContactId) => void; fired: ContactId | null }>(
    { cb: onReady, fired: null },
  );
  useEffect(() => void (refs.current.cb = onReady), [onReady]);
  const saved = pend !== null && linky.contact.id === pend;
  useEffect(() => {
    if (saved && refs.current.fired !== pend) {
      refs.current.fired = pend;
      refs.current.cb(pend);
    }
  }, [pend, saved]);
  const run = useCallback(() => {
    const id = linky.ensure();
    if (id === null) return;
    if (linky.saved) refs.current.cb(id);
    else {
      refs.current.fired = null;
      setPend(id);
    }
  }, [linky]);
  return { run, pending: pend !== null && !saved };
};

const same = (u: string) => u;
export function useEndpointDetail(
  kind: "evoluServer" | "nostrRelay",
  fallback: Route,
  urls: ReadonlyArray<string>,
  render: (url: string) => ReactNode,
) {
  const { t } = useTranslation();
  const route = useRoute(kind);
  const item = useRouteItem(kind, "id", urls, same);
  const [found, setFound] = useState(false);
  if (item._tag === "Found" && !found) setFound(true);
  if (found && item._tag === "NotFound") return null;
  if (route === null || item._tag === "NotFound")
    return h(Redirect, { href: routePath((route && upOf(route)) ?? fallback) });
  return h(AppScreen, {
    route,
    children:
      item._tag === "Loading"
        ? h(UI.LoadingState, { label: t("loading") })
        : render(item.value),
  });
}

export const endpointNew = (
  kind: "evoluServerNew" | "nostrRelayNew",
  id: string,
  label: string,
  value: string,
  onChangeText: (v: string) => void,
  canSave: boolean,
  saveLabel: string,
  tid: string,
  onSubmit: () => void,
) =>
  h(AppScreen, {
    route: { kind },
    children: h(
      UI.Form,
      { onSubmit },
      h(UI.TextField, {
        label,
        id,
        testID: `${tid}-url`,
        value,
        onChangeText,
        placeholder: "wss://...",
        autoCapitalize: "none",
        autoCorrect: false,
        spellCheck: false,
      }),
      h(
        UI.SubmitButton,
        { disabled: !canSave, testID: `${tid}-save` },
        saveLabel,
      ),
    ),
  });
