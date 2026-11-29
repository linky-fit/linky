import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, CodeBlock, ListRow, Sheet, Stack, Text } from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { useState, type ReactNode } from "react";
import { AppScreen } from "./AppScreen";
import { push, useDestination } from "./navigate";
import {
  destinationFromParams,
  destinationKinds,
  pathOf,
  routes,
  titleOf,
  upOf,
  type Destination,
  type DestinationKind,
} from "./routes";

const childrenOf = (destination: Destination): ReadonlyArray<Destination> =>
  destinationKinds
    .map((kind) => destinationFromParams(kind, {}))
    .filter(
      (child): child is Destination =>
        child !== null && upOf(child)?.kind === destination.kind,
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
  const destination = useDestination(kind);
  if (destination === null)
    return <Redirect href={pathOf({ kind: routes[kind].section })} />;
  return (
    <AppScreen destination={destination}>
      <NotBuiltBody destination={destination}>{children}</NotBuiltBody>
    </AppScreen>
  );
}

export function NotBuiltBody({
  destination,
  children,
}: {
  readonly destination: Destination;
  readonly children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [detailsOpen, setDetailsOpen] = useState(false);
  return (
    <Stack gap="$lg">
      <Text color="$colorMuted">{t("screenNotBuilt")}</Text>
      {children}
      <Stack gap="$none">
        {childrenOf(destination).map((child) => (
          <ListRow
            key={child.kind}
            title={t(titleOf(child.kind))}
            testID={`open-${child.kind}`}
            onPress={() => push(child)}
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
        <CodeBlock>{pathOf(destination)}</CodeBlock>
      </Sheet>
    </Stack>
  );
}
