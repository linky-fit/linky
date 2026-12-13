import type { LnurlAuthAction, LnurlAuthPreview } from "@linky-fit/linkshu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey, Translate } from "@linky-fit/linky-core/i18n/index";
import {
  describeSiteLogin,
  type PendingSiteLogin,
  type SiteLoginRefusal,
  type SiteLoginRequest,
} from "@linky-fit/linky-core/lib/siteLogin";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import {
  lnurlAuthBusyAtom,
  lnurlAuthDoneAtom,
  loginCommandsAtom,
  pendingLnurlAuthAtom,
  pendingSiteLoginAtom,
  siteLoginBusyAtom,
  siteLoginDoneAtom,
} from "@linky-fit/linky-core/state/shell/confirmations";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import {
  Avatar,
  border,
  Button,
  Card,
  Dialog,
  enterScale,
  Icon,
  Image,
  Pill,
  Row,
  Spinner,
  Stack,
  Text,
  type IconName,
} from "@linky-fit/ui";
import { useState, type ReactNode } from "react";
import { useSingleFlight } from "../wallet/useSingleFlight";

type LoginPhase = "confirm" | "busy" | "done";
interface Identity {
  readonly name: string | null;
  readonly npub: string | null;
  readonly picture: string | null;
}

const pop = { opacity: 0, scale: enterScale.pop } as const;
const noop = () => {};
const phaseOf = (busy: boolean, done: boolean): LoginPhase =>
  done ? "done" : busy ? "busy" : "confirm";
const withSite = (text: string, site: string | null): string =>
  text.replaceAll("{site}", site ?? "");

const REFUSAL_COPY: Record<SiteLoginRefusal, readonly [I18nKey, I18nKey]> = {
  "unverified-domain": ["siteLoginCannotVerify", "siteLoginCannotVerifyHint"],
  "callback-not-listed": [
    "siteLoginCallbackNotListed",
    "siteLoginCallbackNotListedHint",
  ],
  "malformed-link": ["siteLoginInvalidLink", "siteLoginInvalidLinkHint"],
  "linkauth-available": [
    "siteLoginSupportsLinky",
    "siteLoginSupportsLinkyHint",
  ],
};
const LNURL_DONE: Record<LnurlAuthAction, I18nKey> = {
  auth: "lnurlAuthDoneAuth",
  link: "lnurlAuthDoneLink",
  login: "lnurlAuthDoneLogin",
  register: "lnurlAuthDoneRegister",
};

function IconRing({
  icon,
  image,
}: {
  readonly icon: IconName;
  readonly image?: string | null;
}) {
  const [failed, setFailed] = useState<string>();
  return (
    <Stack
      width="$hero"
      height="$hero"
      alignItems="center"
      justifyContent="center"
      borderRadius="$pill"
      borderWidth={border.emphasis}
      borderColor="$accent"
      overflow="hidden"
      marginBottom="$sm"
    >
      {image != null && image !== failed ? (
        <Image
          src={image}
          width="100%"
          height="100%"
          objectFit="cover"
          aria-hidden
          onError={() => setFailed(image)}
        />
      ) : (
        <Icon name={icon} size="xl" color="$accent" />
      )}
    </Stack>
  );
}

function NoticeBody({
  icon,
  title,
  hint,
  extra,
  status,
  popIn,
}: {
  readonly icon: IconName;
  readonly title: string;
  readonly hint?: string;
  readonly extra?: ReactNode;
  readonly status?: boolean;
  readonly popIn?: boolean;
}) {
  return (
    <Stack
      key={popIn ? "done" : "notice"}
      alignItems="center"
      gap="$sm"
      transition={popIn ? "slow" : null}
      enterStyle={popIn ? pop : null}
    >
      <IconRing icon={icon} />
      <Text
        variant="heading"
        textAlign="center"
        role={status || popIn ? "status" : undefined}
        aria-live={popIn ? "assertive" : undefined}
      >
        {title}
      </Text>
      {status ? <Spinner accessibilityLabel={title} /> : null}
      {extra}
      {hint ? (
        <Text variant="caption" color="$colorMuted" textAlign="center">
          {hint}
        </Text>
      ) : null}
    </Stack>
  );
}

function InfoRow({
  icon,
  text,
}: {
  readonly icon: IconName;
  readonly text: string;
}) {
  return (
    <Row alignItems="flex-start" gap="$sm">
      <Icon name={icon} size="sm" color="$colorMuted" />
      <Text variant="caption" color="$colorMuted" flex={1}>
        {text}
      </Text>
    </Row>
  );
}

function LoginDialog({
  testID,
  title,
  actions,
  children,
}: {
  readonly testID: string;
  readonly title: string;
  readonly actions: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <Dialog
      open
      testID={testID}
      onOpenChange={noop}
      title={title}
      hideTitle
      actions={actions}
    >
      {children}
    </Dialog>
  );
}

function ApprovalDialog({
  identity,
  login,
  onClose,
  onConfirm,
  phase,
  t,
}: {
  readonly identity: Identity;
  readonly login: SiteLoginRequest;
  readonly onClose: () => void;
  readonly onConfirm: () => Promise<void>;
  readonly phase: LoginPhase;
  readonly t: Translate;
}) {
  const confirm = useSingleFlight(onConfirm);
  const isDone = phase === "done";
  const isBusy = phase === "busy" || confirm.busy;
  const { audience, fromOtherScreen, image, linksDevice, name, verified } =
    describeSiteLogin(login);
  const title = isDone
    ? withSite(t("siteLoginDone"), audience)
    : (audience ?? t("siteLoginUnsupported"));
  const doneHint: I18nKey =
    login.channel === "relay"
      ? "siteLoginDoneHint"
      : login.login.delivery.kind === "callback"
        ? "siteLoginDoneReturning"
        : "siteLoginDoneOtherDevice";
  const shortNpub = identity.npub ? formatShortNpub(identity.npub) : null;
  const displayName = identity.name ?? shortNpub ?? "?";

  return (
    <LoginDialog
      testID="site-login-confirm"
      title={title}
      actions={
        isDone ? null : (
          <>
            {audience !== null ? (
              <Button
                loading={isBusy}
                testID="login-confirm"
                onPress={() => void confirm.run()}
              >
                {t(
                  isBusy
                    ? "siteLoginWaiting"
                    : linksDevice
                      ? "siteLoginConfirmDevice"
                      : "siteLoginConfirm",
                )}
              </Button>
            ) : null}
            <Button variant="secondary" disabled={isBusy} onPress={onClose}>
              {t(audience === null ? "close" : "payCancel")}
            </Button>
          </>
        )
      }
    >
      {isDone ? (
        <NoticeBody icon="LockOpen" title={title} hint={t(doneHint)} popIn />
      ) : audience === null ? (
        <NoticeBody
          icon="ShieldAlert"
          title={title}
          hint={t("siteLoginUnsupportedHint")}
        />
      ) : (
        <Stack key="confirm" gap="$lg">
          <Stack alignItems="center" gap="$xs">
            <IconRing icon="KeyRound" image={verified ? image : null} />
            <Text eyebrow>{t("siteLoginTo")}</Text>
            <Text
              variant="title"
              textAlign="center"
              wordWrap="break-word"
              testID="site-login-origin"
            >
              {audience}
            </Text>
            <Row justifyContent="center" marginTop="$xs">
              <Pill
                size="sm"
                tone={verified ? "accent" : "neutral"}
                leading={
                  <Icon
                    name={verified ? "ShieldCheck" : "ShieldAlert"}
                    size="sm"
                    color={verified ? "$accentText" : "$colorMuted"}
                  />
                }
                label={t(
                  verified ? "siteLoginVerified" : "siteLoginUnverified",
                )}
              />
            </Row>
            {name ? (
              <Stack alignItems="center" marginTop="$sm">
                <Text variant="label" bold textAlign="center">
                  {name}
                </Text>
                <Text variant="caption" color="$colorMuted" textAlign="center">
                  {t("siteLoginNameClaim")}
                </Text>
              </Stack>
            ) : null}
          </Stack>
          <Card backgroundColor="$surfaceRaised" gap="$sm" padding="$md">
            <Text eyebrow>{t("siteLoginAs")}</Text>
            <Row>
              <Avatar name={displayName} uri={identity.picture ?? undefined} />
              <Stack flex={1} minWidth={0}>
                <Text bold numberOfLines={1}>
                  {displayName}
                </Text>
                {identity.name && shortNpub ? (
                  <Text
                    variant="caption"
                    mono
                    color="$colorMuted"
                    numberOfLines={1}
                  >
                    {shortNpub}
                  </Text>
                ) : null}
              </Stack>
            </Row>
            <Text variant="caption" color="$colorMuted">
              {withSite(t("siteLoginRevealsProfile"), audience)}
            </Text>
          </Card>
          {linksDevice ? (
            <InfoRow
              icon="Smartphone"
              text={withSite(t("siteLoginLinksDevice"), audience)}
            />
          ) : null}
          <InfoRow
            icon="ShieldCheck"
            text={withSite(t("siteLoginShares"), audience)}
          />
          {fromOtherScreen ? (
            <InfoRow
              icon="ShieldAlert"
              text={withSite(
                t(verified ? "siteLoginCheckAddress" : "siteLoginStartedHere"),
                audience,
              )}
            />
          ) : null}
        </Stack>
      )}
    </LoginDialog>
  );
}

function SiteLoginDialog(p: {
  readonly identity: Identity;
  readonly login: PendingSiteLogin;
  readonly onClose: () => void;
  readonly onConfirm: () => Promise<void>;
  readonly phase: LoginPhase;
  readonly t: Translate;
}): ReactNode {
  const { login, onClose, t } = p;
  if (login.channel === "checking" || login.channel === "refused") {
    const checking = login.channel === "checking";
    const [titleKey, hintKey] = checking
      ? (["siteLoginChecking", "siteLoginCheckingHint"] as const)
      : REFUSAL_COPY[login.reason];
    const title = withSite(t(titleKey), login.origin);
    return (
      <LoginDialog
        testID="site-login-confirm"
        title={title}
        actions={
          <Button variant="secondary" onPress={onClose}>
            {t(checking ? "payCancel" : "close")}
          </Button>
        }
      >
        <NoticeBody
          icon={checking ? "KeyRound" : "ShieldAlert"}
          title={title}
          hint={withSite(t(hintKey), login.origin)}
          status={checking}
        />
      </LoginDialog>
    );
  }
  return <ApprovalDialog {...p} login={login} />;
}

function LnurlAuthDialog({
  confirmation,
  onClose,
  onConfirm,
  phase,
  t,
}: {
  readonly confirmation: LnurlAuthPreview;
  readonly onClose: () => void;
  readonly onConfirm: () => Promise<void>;
  readonly phase: LoginPhase;
  readonly t: Translate;
}) {
  const confirm = useSingleFlight(onConfirm);
  const isDone = phase === "done";
  const isBusy = phase === "busy" || confirm.busy;
  const title = isDone
    ? t(LNURL_DONE[confirmation.action])
    : confirmation.domain;
  return (
    <LoginDialog
      testID="lnurl-auth-confirm"
      title={title}
      actions={
        isDone ? null : (
          <>
            <Button
              loading={isBusy}
              testID="login-confirm"
              onPress={() => void confirm.run()}
            >
              {t("lnurlAuthConfirm")}
            </Button>
            <Button variant="secondary" disabled={isBusy} onPress={onClose}>
              {t("payCancel")}
            </Button>
          </>
        )
      }
    >
      {isDone ? (
        <NoticeBody
          icon="LockOpen"
          title={title}
          hint={t("lnurlAuthDoneHint")}
          popIn
          extra={
            <Text bold color="$accentText" textAlign="center">
              {confirmation.domain}
            </Text>
          }
        />
      ) : (
        <Stack key="pending" alignItems="center" gap="$sm">
          <IconRing icon="Lock" />
          <Text bold textAlign="center">
            {title}
          </Text>
        </Stack>
      )}
    </LoginDialog>
  );
}

export function LoginOverlay() {
  const { t } = useTranslation();
  const commands = useAtomValue(loginCommandsAtom);
  const pendingLnurlAuth = useAtomValue(pendingLnurlAuthAtom);
  const lnurlPhase = phaseOf(
    useAtomValue(lnurlAuthBusyAtom),
    useAtomValue(lnurlAuthDoneAtom),
  );
  const pendingSite = useAtomValue(pendingSiteLoginAtom);
  const sitePhase = phaseOf(
    useAtomValue(siteLoginBusyAtom),
    useAtomValue(siteLoginDoneAtom),
  );
  const npub = useAtomValue(currentNpubAtom);
  const { effectiveProfileName, effectiveProfilePicture } =
    useEffectiveProfile();
  if (commands === null) return null;
  if (pendingSite)
    return (
      <SiteLoginDialog
        identity={{
          name: effectiveProfileName,
          npub,
          picture: effectiveProfilePicture,
        }}
        login={pendingSite}
        onClose={() => commands.read().closeSiteLoginConfirmation()}
        onConfirm={() => commands.read().confirmSiteLogin()}
        phase={sitePhase}
        t={t}
      />
    );
  if (pendingLnurlAuth)
    return (
      <LnurlAuthDialog
        confirmation={pendingLnurlAuth}
        onClose={() => commands.read().closeLnurlAuthConfirmation()}
        onConfirm={() => commands.read().confirmLnurlAuth()}
        phase={lnurlPhase}
        t={t}
      />
    );
  return null;
}
