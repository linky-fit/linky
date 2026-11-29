import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, CodeBlock, ListRow, Sheet, Stack, Text } from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { useState, type ReactNode } from "react";
import { AppScreen } from "./AppScreen";
import { useNavigate, useRoute } from "./navigate";
import {
  destinationKinds,
  routeFromParams,
  routePath,
  routes,
  titleOf,
  upOf,
  type DestinationKind,
  type Route,
} from "./routes";

const childrenOf = (route: Route): ReadonlyArray<Route> =>
  destinationKinds
    .map((kind) => routeFromParams(kind, {}))
    .filter(
      (child): child is Route =>
        child !== null && upOf(child)?.kind === route.kind,
    );

/** Until a destination's screen is built: its title, the screens below it and its path in a sheet. Deleted with the last placeholder. */
export function NotBuilt({
  kind,
  children,
}: {
  readonly kind: DestinationKind;
  /** What the placeholder already lists, e.g. a list's entries. */
  readonly children?: ReactNode;
}) {
  const route = useRoute(kind);
  if (route === null)
    return <Redirect href={routePath({ kind: routes[kind].section })} />;
  return (
    <AppScreen route={route}>
      <NotBuiltBody route={route}>{children}</NotBuiltBody>
    </AppScreen>
  );
}

export function NotBuiltBody({
  route,
  children,
}: {
  readonly route: Route;
  readonly children?: ReactNode;
}) {
  const { t } = useTranslation();
  const { pushRoute } = useNavigate();
  const [detailsOpen, setDetailsOpen] = useState(false);
  return (
    <Stack gap="$lg">
      <Text color="$colorMuted">{t("screenNotBuilt")}</Text>
      {children}
      <Stack gap="$none">
        {childrenOf(route).map((child) => (
          <ListRow
            key={child.kind}
            title={t(titleOf(child.kind))}
            testID={`open-${child.kind}`}
            onPress={() => pushRoute(child)}
          />
        ))}
      </Stack>
      <Button variant="secondary" onPress={() => setDetailsOpen(true)}>
        {t("details")}
      </Button>
      <Sheet
        open={detailsOpen}
        onOpenChange={setDetailsOpen}
        title={t("details")}
      >
        <CodeBlock>{routePath(route)}</CodeBlock>
      </Sheet>
    </Stack>
  );
}
