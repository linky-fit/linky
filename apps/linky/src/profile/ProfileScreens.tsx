import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { parseProfileGeneralStatus } from "@linky-fit/linky-core/lib/contacts";
import { useTranslation } from "@linky-fit/linky-core/react/misc";
import * as RProf from "@linky-fit/linky-core/react/profile";
import * as SCon from "@linky-fit/linky-core/state/contacts";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session";
import { profileShareOverlayOpenAtom } from "@linky-fit/linky-core/state/shell";
import * as U from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import * as R from "react";
import * as CH from "../contacts/helpers";
import { uploadProfilePicture } from "../files/usePickFiles";
import { AppScreen } from "../navigation/AppScreen";
import { canWriteNfc } from "../nfc/nfc";
import { useWriteProfileToNfc } from "../nfc/useNfcWrite";
import { useScreenUpsideDown } from "../platform/device";
import { useAvatarPhoto, useOwnProfileRead } from "./useAvatarPhoto";
const EDIT_ROUTE = { kind: "profileEdit" } as const;
type P<C extends R.ElementType> = R.ComponentProps<C>;
const btn = (
  label: string,
  onPress: () => void,
  variant?: P<typeof UI.Button>["variant"],
  p?: Omit<P<typeof UI.Button>, "children" | "onPress" | "variant">,
) => (
  <UI.Button variant={variant} onPress={onPress} {...p}>
    {label}
  </UI.Button>
);
const txt = (
  s: string,
  variant?: P<typeof UI.Text>["variant"],
  p?: Omit<P<typeof UI.Text>, "children" | "variant">,
) => (
  <UI.Text variant={variant} {...p}>
    {s}
  </UI.Text>
);
const av = (name: string, uri?: string | null, size: "sm" | "lg" = "lg") => (
  <UI.Avatar name={name} uri={uri ?? undefined} size={size} />
);
const tf = (
  label: string,
  value: string,
  onChangeText: (v: string) => void,
  testID: string,
  p?: Omit<
    P<typeof UI.TextField>,
    "label" | "value" | "onChangeText" | "testID"
  >,
) => (
  <UI.TextField
    label={label}
    value={value}
    onChangeText={onChangeText}
    testID={testID}
    {...p}
  />
);
const dlg = (
  open: boolean,
  close: () => void,
  title: string,
  p: Omit<P<typeof UI.Dialog>, "open" | "onOpenChange" | "title">,
) => (
  <UI.Dialog
    open={open}
    onOpenChange={(o) => !o && close()}
    title={title}
    {...p}
  />
);
function OwnLightningAddressClaimedDialog() {
  const { t } = useTranslation();
  const [addr, setAddr] = useAtom(SCon.claimedOwnLightningAddressAtom);
  if (addr === null) return null;
  const close = () => setAddr(null);
  return dlg(true, close, t("claimOwnLightningAddressCongratsTitle"), {
    testID: "profile-own-ln-address-claimed",
    actions: btn(t("claimOwnLightningAddressCongratsAction"), close),
    children: (
      <UI.Stack gap="$md" alignItems="center">
        <UI.Pill label={addr} leading={<UI.Icon name="Zap" />} />
        {txt(t("claimOwnLightningAddressCongratsBody"), undefined, {
          color: "$colorSubtle",
          textAlign: "center",
        })}
      </UI.Stack>
    ),
  });
}
function OwnAddressClaimNote() {
  const { t } = useTranslation();
  const { claim } = RProf.useOwnAddressClaimStore();
  const { available, giveUp } = RProf.useOwnAddressClaimGiveUp();
  const [conf, setConf] = R.useState<SCon.PendingOwnAddressClaim | null>(null);
  if (claim === null) return null;
  const close = () => setConf(null);
  const st =
    claim.phase === "named"
      ? t("claimOwnLightningAddressProfilePending")
      : claim.refusal === undefined
        ? t("claimOwnLightningAddressUnpaid")
        : RProf.claimRefusalText(t, claim.refusal);
  const confirmGiveUp = () => {
    if (conf !== null) void giveUp(conf);
    close();
  };
  return (
    <UI.Stack gap="$xs" alignItems="flex-start">
      {txt(`${claim.lightningAddress}: ${st}`, "caption", {
        color: "$colorMuted",
        testID: "profile-own-ln-address-pending",
      })}
      {available &&
        btn(
          t("claimOwnLightningAddressGiveUp"),
          () => setConf(claim),
          "secondary",
          {
            size: "sm",
            testID: "profile-own-ln-address-give-up",
          },
        )}
      {dlg(conf !== null, close, claim.lightningAddress, {
        description: t("claimOwnLightningAddressGiveUpBody"),
        actions: (
          <>
            {btn(t("claimOwnLightningAddressGiveUp"), confirmGiveUp, "danger", {
              testID: "profile-own-ln-address-give-up-confirm",
            })}
            {btn(t("back"), close, "secondary")}
          </>
        ),
      })}
    </UI.Stack>
  );
}
export function ProfileView() {
  const qrTarget = UI.useTourTarget("profile-qr");
  const { t } = useTranslation();
  const copy = CH.useCopyText();
  const share = CH.useShareText();
  const npub = useAtomValue(currentNpubAtom);
  const p = RProf.useEffectiveProfile();
  const status = useAtomValue(SCon.myProfileAtom, (m) => m.status);
  const owned = useAtomValue(
    SCon.ownedLightningAddressesAtom,
    (a) => a.addresses,
  );
  const [shareOpen, setShareOpen] = R.useState(false);
  const nfc = useWriteProfileToNfc();
  if (!npub) return <UI.EmptyState title={t("profileMissingNpub")} />;
  const name = p.effectiveProfileName ?? U.formatShortNpub(npub);
  const ln = p.effectiveMyLightningAddress;
  const url = U.buildOwnProfileShareUrl(npub, ln, owned);
  const statusText = parseProfileGeneralStatus(status).text;
  const actions: ReadonlyArray<
    readonly [UI.IconName, string, () => Promise<void>]
  > = [
    ["Copy", t("copyProfileLink"), () => copy(url)],
    ["Copy", t("copyNpub"), () => copy(npub)],
    ...(CH.canShareText()
      ? ([["Share2", t("share"), () => share(url)]] as const)
      : []),
  ];
  return (
    <UI.Stack alignItems="center" gap="$sm" testID="profile-detail">
      {av(name, p.effectiveProfilePicture)}
      {txt(name, "display", { textAlign: "center", testID: "profile-name" })}
      <UI.Stack ref={qrTarget}>
        <UI.QRCode
          value={npub}
          accessibilityLabel={t("copy")}
          tooltip={t("copy")}
          onPress={() => void copy(npub)}
        />
      </UI.Stack>
      {ln &&
        btn(U.formatShortLightningAddress(ln), () => void copy(ln), "ghost", {
          size: "sm",
          icon: "Zap",
          "aria-label": t("lightningAddress"),
        })}
      {btn(t("shareProfile"), () => setShareOpen(true), undefined, {
        icon: "Share2",
        borderRadius: "$pill",
        testID: "profile-share",
      })}
      {canWriteNfc() &&
        btn(
          t("uploadProfileToNfc"),
          () => void nfc.writeProfile(),
          "secondary",
          {
            size: "sm",
            icon: "Radio",
            testID: "profile-nfc",
          },
        )}
      {nfc.dialog}
      {statusText &&
        txt(statusText, undefined, {
          color: "$colorMuted",
          textAlign: "center",
          testID: "profile-status",
        })}
      <OwnLightningAddressClaimedDialog />
      <UI.Sheet
        open={shareOpen}
        onOpenChange={setShareOpen}
        title={t("shareProfile")}
      >
        {actions.map(([icon, label, run]) => (
          <UI.ListRow
            key={label}
            testID="profile-share-action"
            icon={icon}
            title={label}
            chevron={false}
            onPress={() => {
              setShareOpen(false);
              void run();
            }}
          />
        ))}
      </UI.Sheet>
    </UI.Stack>
  );
}
export function ProfileEditScreen() {
  const lnTarget = UI.useTourTarget("profile-ln-address");
  const { t } = useTranslation();
  const navigate = CH.useContactsNavigate(EDIT_ROUTE);
  const platform = R.useMemo<RProf.ProfileEditorPlatform>(
    () => ({
      avatarCache: null,
      navigate,
      preparePicture: uploadProfilePicture,
    }),
    [navigate],
  );
  const ed = RProf.useProfileEditor(platform);
  const photo = useAvatarPhoto({
    onSelected: ed.onProfilePhotoSelected,
    onError: ed.onProfilePhotoError,
  });
  const npub = useAtomValue(currentNpubAtom);
  const profile = RProf.useEffectiveProfile();
  const owned = useAtomValue(SCon.ownedLightningAddressesAtom);
  const read = useOwnProfileRead();
  const isRead = read.read === "read";
  const { isProfileEditing, setIsProfileEditing, toggleProfileEditing } = ed;
  const own = RProf.useOwnLightningAddressPurchase(ed);
  const lnRef = R.useRef<R.ComponentRef<typeof UI.TextField>>(null);
  R.useEffect(() => {
    if (isRead && !isProfileEditing) toggleProfileEditing();
  }, [isProfileEditing, isRead, toggleProfileEditing]);
  R.useEffect(() => () => setIsProfileEditing(false), [setIsProfileEditing]);
  const restoreLn =
    owned.addresses.map((a) => a.trim().toLowerCase()).find(Boolean) ??
    profile.derivedProfile?.lnAddress ??
    null;
  const canRestore =
    restoreLn !== null &&
    ed.profileEditLnAddress.trim().toLowerCase() !== restoreLn;
  const canSave =
    ed.profileEditsSavable &&
    !ed.unregisteredOwnLightningAddress &&
    !(own.ownAddressMode && !own.isOwnAddressDraft);
  const previewName =
    ed.profileEditName.trim() ||
    profile.effectiveProfileName ||
    (npub ? U.formatShortNpub(npub) : "");
  if (read.read === "failed")
    return (
      <AppScreen route={EDIT_ROUTE}>
        <UI.EmptyState
          icon="CircleAlert"
          title={t("profileReadFailedTitle")}
          description={t("profileReadFailedBody")}
          action={btn(t("profileReadRetry"), read.retry, undefined, {
            testID: "profile-read-retry",
          })}
        />
      </AppScreen>
    );
  if (!isRead || !isProfileEditing)
    return (
      <AppScreen route={EDIT_ROUTE}>
        <UI.LoadingState label={t("loading")} />
      </AppScreen>
    );
  const uploadLeading = ed.profileCustomPictureUrl ? (
    av(t("profileUploadPhoto"), ed.profileCustomPictureUrl, "sm")
  ) : (
    <UI.Icon name="Plus" size="lg" />
  );
  const lnTrailing = (
    <UI.Row alignItems="center" gap="$xs">
      {own.ownAddressMode &&
        txt(own.ownAddressSuffix, "caption", {
          color: "$colorMuted",
          numberOfLines: 1,
          testID: "profile-own-ln-address-suffix",
        })}
      {canRestore && (
        <UI.IconButton
          icon="RefreshCcw"
          size="sm"
          fullTouchTarget
          accessibilityLabel={t("restore")}
          onPress={() => own.restoreLnAddress(restoreLn)}
        />
      )}
    </UI.Row>
  );
  return (
    <AppScreen
      route={EDIT_ROUTE}
      footer={
        canSave
          ? btn(t("saveChanges"), () => void ed.saveProfileEdits(), undefined, {
              icon: "Save",
              loading: ed.profileIsSaving,
              testID: "profile-save",
            })
          : undefined
      }
    >
      <UI.Stack gap="$md" testID="profile-edit">
        <UI.Stack alignItems="center">
          {av(
            previewName,
            ed.profileEditPicture || profile.effectiveProfilePicture,
          )}
        </UI.Stack>
        {photo.ui}
        <UI.Row gap="$sm" alignItems="stretch">
          <UI.OptionTile
            flex={1}
            icon="RefreshCcw"
            label={t("shuffleAvatar")}
            selected={ed.profileSelectedPictureKind === "generated"}
            onPress={ed.shuffleProfileAvatar}
          />
          <UI.OptionTile
            flex={1}
            label={t("profileUploadPhoto")}
            leading={uploadLeading}
            selected={ed.profileSelectedPictureKind === "custom"}
            onPress={photo.pick}
          />
        </UI.Row>
        {tf(
          t("name"),
          ed.profileEditName,
          ed.setProfileEditName,
          "profile-edit-name",
          {
            placeholder: t("name"),
          },
        )}
        <UI.Stack ref={lnTarget} gap="$sm">
          <UI.TextField
            ref={lnRef}
            label={t("lightningAddress")}
            value={
              own.ownAddressMode
                ? own.ownAddressUsername
                : ed.profileEditLnAddress
            }
            onChangeText={own.changeLnAddress}
            placeholder={own.ownAddressMode ? t("name") : t("lightningAddress")}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            error={own.error ?? undefined}
            testID="profile-edit-ln-address"
            trailing={lnTrailing}
          />
          <OwnAddressClaimNote />
          {own.ownAddressMode || own.isOwnAddressDraft ? (
            btn(own.purchaseLabel, () => void own.purchase(), undefined, {
              alignSelf: "flex-start",
              loading: own.confirming,
              disabled: own.purchaseDisabled,
              tooltip: own.insufficientBalance
                ? t("payInsufficient")
                : undefined,
              testID: "profile-own-ln-address-purchase",
            })
          ) : (
            <UI.Button
              alignSelf="flex-start"
              variant="secondary"
              icon="Zap"
              testID="profile-own-ln-address"
              onPress={() => {
                own.startOwnAddress();
                const el = lnRef.current;
                if (el !== null && "focus" in el) el.focus();
              }}
            >
              {t("claimOwnLightningAddressStart")}
            </UI.Button>
          )}
        </UI.Stack>
        {tf(
          t("status"),
          ed.profileEditStatus,
          ed.setProfileEditStatus,
          "profile-edit-status",
        )}
      </UI.Stack>
      <OwnLightningAddressClaimedDialog />
    </AppScreen>
  );
}
export function ProfileShareOverlay() {
  const { t } = useTranslation();
  const [open, setOpen] = useAtom(profileShareOverlayOpenAtom);
  const npub = useAtomValue(currentNpubAtom);
  const { effectiveProfileName, effectiveProfilePicture } =
    RProf.useEffectiveProfile();
  const upsideDown = useScreenUpsideDown();
  if (!open || !npub) return null;
  const name = effectiveProfileName ?? U.formatShortNpub(npub);
  const close = () => setOpen(false);
  return dlg(true, close, t("myNpubQr"), {
    hideTitle: true,
    fullScreen: true,
    children: (
      <UI.Stack flex={1} justifyContent="center" onPress={close}>
        <UI.Stack alignItems="center" rotate={upsideDown ? "0deg" : "180deg"}>
          {av(name, effectiveProfilePicture)}
          {txt(name, "display", { textAlign: "center" })}
          <UI.QRCode
            value={U.optimizeCaseInsensitiveQrPayload(npub)}
            accessibilityLabel={t("myNpubQr")}
          />
        </UI.Stack>
      </UI.Stack>
    ),
  });
}
