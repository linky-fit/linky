import { ALL_SIGNER_PERMISSIONS } from "@linky-fit/linkstr";
import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import type { ConnectedApp } from "@linky-fit/linky-core/lib/connectedApps";
import type { WriteOutcome } from "@linky-fit/linky-core/lib/storeWrite";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  connectedAppsAtom,
  removeConnectedApp,
  setConnectedAppPermissions,
} from "@linky-fit/linky-core/state/connectedApps/store";
import { formatDateTime } from "@linky-fit/linky-core/utils/formatting";
import {
  Button,
  Dialog,
  ListRow,
  LoadingState,
  Section,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useFocusEffect } from "expo-router";
import { useCallback, useContext, useState } from "react";
import {
  ASKED_ACTIONS,
  MESSAGE_ACTIONS,
  PUBLIC_ACTIONS,
  READ_MESSAGES,
  signerActionOf,
  type SignerAction,
  unnamedKindLabel,
} from "../login/signerActions";
import { useConnectedAppLabel } from "../login/useConnectedAppLabel";
import { AppScreen } from "../navigation/AppScreen";
import { useGoBack, useRoute, useRouteItem } from "../navigation/navigate";
import { ToggleRow } from "./ToggleRow";
import { useSyncedValue } from "./useSyncedValue";

const LIST = { kind: "settingsConnectedApps" } as const;

const idOf = ({ id }: ConnectedApp) => id;

/** One connected app: what it says about itself, what it may do without asking, and disconnecting it. */
export function ConnectedAppScreen() {
  const { t } = useTranslation();
  const route = useRoute("settingsConnectedApp");
  const apps = useAtomValue(connectedAppsAtom);
  const app = useRouteItem("settingsConnectedApp", "id", apps, idOf);
  if (route === null || app._tag === "NotFound") return <BackToList />;
  return (
    <AppScreen route={route}>
      {app._tag === "Loading" ? (
        <LoadingState label={t("loading")} />
      ) : (
        <ConnectedAppDetail key={app.value.id} app={app.value} />
      )}
    </AppScreen>
  );
}

/** Leaves once the app is gone, whether the user disconnected it here or it logged out itself. */
function BackToList() {
  const goBack = useGoBack();
  useFocusEffect(useCallback(() => goBack(LIST, LIST), [goBack]));
  return null;
}

function ConnectedAppDetail({ app }: { readonly app: ConnectedApp }) {
  const { lang, t } = useTranslation();
  const { name } = useConnectedAppLabel()(app);
  const url = app.url?.trim();
  return (
    <Stack gap="$xl">
      <Stack gap="$md">
        <Stack gap="$xs">
          <Text variant="heading" wordWrap="break-word" numberOfLines={4}>
            {name}
          </Text>
          {url ? (
            <Text color="$colorMuted" wordWrap="break-word" numberOfLines={4}>
              {url}
            </Text>
          ) : null}
          {app.name?.trim() || url ? (
            <Text variant="caption" color="$colorMuted">
              {t("connectedAppUnverified")}
            </Text>
          ) : null}
        </Stack>
        <Text variant="caption" color="$colorMuted">
          {t("connectedAppSince").replace(
            "{date}",
            formatDateTime(app.connectedAtSec * 1000, lang),
          )}
        </Text>
      </Stack>
      <Permissions app={app} />
      <DisconnectButton app={app} name={name} />
    </Stack>
  );
}

/** What the switches show, and the one change that led there: only that is stored. */
interface Shown {
  readonly granted: ReadonlyArray<string>;
  readonly permissions: ReadonlyArray<string>;
  readonly allowed: boolean;
}

function Permissions({ app }: { readonly app: ConnectedApp }) {
  const { t } = useTranslation();
  const registry = useContext(RegistryContext);
  const { id } = app;
  const save = useCallback(
    async ({ permissions, allowed }: Shown): Promise<WriteOutcome> =>
      (await setConnectedAppPermissions(registry, id, permissions, allowed))
        ? { ok: true }
        : { ok: false, error: t("connectedAppsNotSaved") },
    [id, registry, t],
  );
  const [shown, setShown] = useSyncedValue<Shown>(
    { granted: app.permissions, permissions: [], allowed: true },
    save,
  );
  const granted = shown?.granted ?? app.permissions;
  const [confirming, setConfirming] = useState<"all" | "read" | null>(null);
  // An unnamed kind's row stays after it is switched off, so the user can switch it back.
  const [revoked, setRevoked] = useState<ReadonlyArray<string>>([]);
  const unnamed = [...new Set([...granted, ...revoked])]
    .filter((p) => p !== ALL_SIGNER_PERMISSIONS && !signerActionOf(p))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

  const all = granted.includes(ALL_SIGNER_PERMISSIONS);
  const allow = (permissions: ReadonlyArray<string>) =>
    setShown({
      granted: [...new Set([...granted, ...permissions])],
      permissions,
      allowed: true,
    });
  const revoke = (permissions: ReadonlyArray<string>) =>
    setShown({
      granted: granted.filter((p) => !permissions.includes(p)),
      permissions,
      allowed: false,
    });
  const close = () => setConfirming(null);
  const actionRow = (action: SignerAction) => (
    <ToggleRow
      key={action.label}
      title={t(action.label)}
      value={action.permissions.some((p) => granted.includes(p))}
      onValueChange={(on) => {
        if (!on) revoke(action.permissions);
        else if (action === READ_MESSAGES) setConfirming("read");
        else allow(action.permissions);
      }}
      testID={`connected-app-${action.label}`}
    />
  );

  return (
    <>
      <Section grouped>
        <ToggleRow
          title={t("connectedAppApproveAll")}
          value={all}
          onValueChange={(on) =>
            on ? setConfirming("all") : revoke([ALL_SIGNER_PERMISSIONS])
          }
          testID="connected-app-approve-all"
        />
      </Section>
      {all ? null : (
        <>
          <Section grouped title={t("connectedAppWithoutAsking")}>
            {PUBLIC_ACTIONS.map(actionRow)}
          </Section>
          <Section grouped title={t("connectedAppMessages")}>
            {MESSAGE_ACTIONS.map(actionRow)}
          </Section>
          {unnamed.length === 0 ? null : (
            <Section grouped title={t("connectedAppOtherKinds")}>
              {unnamed.map((permission) => (
                <ToggleRow
                  key={permission}
                  title={unnamedKindLabel(permission, t)}
                  value={granted.includes(permission)}
                  onValueChange={(on) => {
                    if (on) return allow([permission]);
                    setRevoked((before) => [...before, permission]);
                    revoke([permission]);
                  }}
                  testID={`connected-app-${permission}`}
                />
              ))}
            </Section>
          )}
        </>
      )}
      <Section grouped title={t("connectedAppAlwaysAsks")}>
        {ASKED_ACTIONS.map(({ label }) => (
          <ListRow key={label} title={t(label)} />
        ))}
      </Section>
      <ConfirmGrant
        open={confirming === "all"}
        title={t("connectedAppApproveAll")}
        description={t("connectedAppApproveAllWarning")}
        onClose={close}
        onConfirm={() => allow([ALL_SIGNER_PERMISSIONS])}
      />
      <ConfirmGrant
        open={confirming === "read"}
        title={t(READ_MESSAGES.label)}
        description={t("connectedAppReadWarning")}
        onClose={close}
        onConfirm={() => allow(READ_MESSAGES.permissions)}
      />
    </>
  );
}

function ConfirmGrant({
  open,
  title,
  description,
  onClose,
  onConfirm,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly description: string;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={open}
      onOpenChange={onClose}
      title={title}
      description={description}
      actions={
        <>
          <Button
            testID="connected-app-allow"
            onPress={() => {
              onConfirm();
              onClose();
            }}
          >
            {t("connectedAppAllow")}
          </Button>
          <Button variant="secondary" onPress={onClose}>
            {t("cancel")}
          </Button>
        </>
      }
    />
  );
}

function DisconnectButton({
  app,
  name,
}: {
  readonly app: ConnectedApp;
  readonly name: string;
}) {
  const { t } = useTranslation();
  const registry = useContext(RegistryContext);
  const pushToast = usePushToast();
  const action = useArmedAction(t("connectedAppDisconnectArmedHint"));
  return (
    <Button
      variant={action.armed ? "danger" : "secondary"}
      testID="connected-app-disconnect"
      onPress={() =>
        action.confirm(async () =>
          pushToast(
            (await removeConnectedApp(registry, app.id, "user"))
              ? t("connectedAppDisconnected").replace("{app}", name)
              : t("connectedAppsNotSaved"),
          ),
        )
      }
    >
      {t("connectedAppDisconnect")}
    </Button>
  );
}
