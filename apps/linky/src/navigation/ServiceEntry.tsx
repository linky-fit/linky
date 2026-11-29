import { useAtomValue } from "@linky-fit/linkstr-react";
import { nostrRelayUrlsAtom } from "@linky-fit/linky-core/state/messages/relays";
import { evoluServersAtom } from "@linky-fit/linky-core/state/session/evoluSettings";
import { mintInfoDedupedAtom } from "@linky-fit/linky-core/state/wallet/mintInfo";
import { ListRow, Stack } from "@linky-fit/ui";
import { Atom } from "effect/reactivity";
import { Redirect } from "expo-router";
import { AppScreen } from "./AppScreen";
import { deviceSaltAtom } from "./deviceSalt";
import { push, useDestination } from "./navigate";
import { NotBuiltBody } from "./NotBuilt";
import { pathOf, routes, serviceUrlId, upOf, type ServiceKind } from "./routes";
import { resolveSaltedId } from "./saltedId";

const serviceUrlsAtoms: Readonly<
  Record<ServiceKind, Atom.Atom<ReadonlyArray<string>>>
> = {
  mint: Atom.readable((get) =>
    get(mintInfoDedupedAtom).map(({ canonicalUrl }) => canonicalUrl),
  ),
  nostrRelay: nostrRelayUrlsAtom,
  evoluServer: Atom.readable((get) => get(evoluServersAtom).configuredUrls),
};

/** The device's entries of a service list, each opening its screen. */
export function ServiceEntryRows({ kind }: { readonly kind: ServiceKind }) {
  const urls = useAtomValue(serviceUrlsAtoms[kind]);
  const salt = useAtomValue(deviceSaltAtom);
  return (
    <Stack gap="$none">
      {urls.map((url) => (
        <ListRow
          key={url}
          title={url}
          testID={`open-${kind}`}
          onPress={() => push({ kind, id: serviceUrlId(kind, url, salt) })}
        />
      ))}
    </Stack>
  );
}

/** A service entry's screen, opening its list when the device holds no entry the path names. */
export function ServiceEntryScreen({ kind }: { readonly kind: ServiceKind }) {
  const destination = useDestination(kind);
  const urls = useAtomValue(serviceUrlsAtoms[kind]);
  const salt = useAtomValue(deviceSaltAtom);
  const entry =
    destination &&
    resolveSaltedId(destination.id, urls, (url) =>
      serviceUrlId(kind, url, salt),
    );
  if (destination === null || entry?._tag !== "Found")
    return (
      <Redirect
        href={pathOf(
          (destination && upOf(destination)) ?? { kind: routes[kind].section },
        )}
      />
    );
  return (
    <AppScreen destination={destination}>
      <NotBuiltBody destination={destination} />
    </AppScreen>
  );
}
