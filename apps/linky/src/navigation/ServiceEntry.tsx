import { useAtomValue } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { nostrRelayUrlsAtom } from "@linky-fit/linky-core/state/messages/relays";
import { evoluServersAtom } from "@linky-fit/linky-core/state/session/evoluSettings";
import { appOwnerIdAtom } from "@linky-fit/linky-core/state/session/store";
import { mintInfoDedupedAtom } from "@linky-fit/linky-core/state/wallet/mintInfo";
import { ListRow, LoadingState, Stack } from "@linky-fit/ui";
import { Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { Redirect } from "expo-router";
import { AppScreen } from "./AppScreen";
import { useNavigate, useRoute, useRouteItem } from "./navigate";
import { NotBuiltBody } from "./NotBuilt";
import { routePath, routes, upOf, type ServiceKind } from "./routes";

/** Each service list as the device holds it; null while it is still loading. */
const serviceUrlsAtoms: Readonly<
  Record<ServiceKind, Atom.Atom<ReadonlyArray<string> | null>>
> = {
  // The mint list is the app owner's, so it is there only once the store names the owner.
  mint: Atom.readable((get) =>
    Option.isSome(AsyncResult.value(get(appOwnerIdAtom)))
      ? get(mintInfoDedupedAtom).map(({ canonicalUrl }) => canonicalUrl)
      : null,
  ),
  nostrRelay: nostrRelayUrlsAtom,
  evoluServer: Atom.readable((get) => get(evoluServersAtom).configuredUrls),
};

const urlOf = (url: string) => url;

/** The device's entries of a service list, each opening its screen. */
export function ServiceEntryRows({ kind }: { readonly kind: ServiceKind }) {
  const urls = useAtomValue(serviceUrlsAtoms[kind]) ?? [];
  const { push } = useNavigate();
  return (
    <Stack gap="$none">
      {urls.map((url) => (
        <ListRow
          key={url}
          title={url}
          testID={`open-${kind}`}
          onPress={() => push({ kind, id: url })}
        />
      ))}
    </Stack>
  );
}

/** A service entry's screen, opening its list when the device holds no entry the path names. */
export function ServiceEntryScreen({ kind }: { readonly kind: ServiceKind }) {
  const { t } = useTranslation();
  const route = useRoute(kind);
  const entry = useRouteItem(
    kind,
    "id",
    useAtomValue(serviceUrlsAtoms[kind]),
    urlOf,
  );
  if (route === null || entry._tag === "NotFound")
    return (
      <Redirect
        href={routePath(
          (route && upOf(route)) ?? { kind: routes[kind].section },
        )}
      />
    );
  return (
    <AppScreen route={route}>
      {entry._tag === "Loading" ? (
        <LoadingState label={t("loading")} />
      ) : (
        <NotBuiltBody route={route} />
      )}
    </AppScreen>
  );
}
