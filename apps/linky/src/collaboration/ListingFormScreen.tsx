import {
  identityFromNsec,
  LISTING_DESCRIPTION_MAX_LENGTH,
  listingPriceKind,
  type ListingSide,
} from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import {
  contactGroupLabel,
  LISTING_AUDIENCE_KINDS,
  listingAudienceColumn,
  listingAudienceOfRecord,
  type ListingAudience,
} from "@linky-fit/linky-core/lib/listingAudience";
import {
  defaultListingUnit,
  encodeListingImage,
  filterListingAmountInput,
  LISTING_SIDES,
  listingCurrencyLabel,
  listingFractionDigits,
  listingOfRecord,
  listingPriceInput,
  listingPriceUnits,
  listingWireCurrency,
  normalizeListingAmount,
} from "@linky-fit/linky-core/lib/listings";
import { runWrite } from "@linky-fit/linky-core/lib/storeWrite";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import { useListingsRepository } from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { listingRecordsAtom } from "@linky-fit/linky-core/state/contacts/listingRows";
import { contactGroupsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import {
  currentNsecAtom,
  currentPubkeyAtom,
} from "@linky-fit/linky-core/state/session/session";
import { getChatAttachmentRejection } from "@linky-fit/linky-core/lib/privateImageUpload";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { allowedDisplayCurrenciesAtom } from "@linky-fit/linky-core/state/shell/displayPrefs";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { createId, type ListingRecord } from "@linky-fit/linksync";
import {
  Button,
  LoadingState,
  Row,
  SegmentedControl,
  SelectField,
  Stack,
  Text,
  TextField,
  useTourTarget,
} from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate, useRoute, useRouteItem } from "../navigation/navigate";
import { routePath, upOf, type Destination } from "../navigation/routes";
import { useSingleFlight } from "../wallet/useSingleFlight";
import { uploadStagedFile } from "../files/privateFileUpload";
import { usePickFiles } from "../files/usePickFiles";
import { releaseStagedFile } from "../platform/pickedFiles";
import type { StagedFile } from "../platform/stagedFile";
import { ListingImage, PickedListingImage } from "./ListingImage";

const SIDE_KEYS: Record<ListingSide, I18nKey> = {
  offer: "listingSideOffer",
  want: "listingSideWant",
};

const isSide = (side: string): side is ListingSide =>
  LISTING_SIDES.some((value) => value === side);

type AudienceKind = ListingAudience["kind"];

const AUDIENCE_KEYS: Record<AudienceKind, { label: I18nKey; hint: I18nKey }> = {
  network: {
    label: "listingAudienceNetwork",
    hint: "listingAudienceNetworkHint",
  },
  contacts: {
    label: "listingAudienceContacts",
    hint: "listingAudienceContactsHint",
  },
  group: { label: "listingAudienceGroup", hint: "listingAudienceGroupHint" },
};

const idOf = (record: ListingRecord) => record.id;

interface FormInitial {
  readonly side: ListingSide;
  readonly audience: ListingAudience | null;
  readonly title: string;
  readonly description: string;
  readonly unit: string;
  readonly amount: string;
  readonly currency: string;
}

/**
 * The form screen's one way out: the first exit leaves, and every later one,
 * from the form or the screen, stays put. The screen stays pressable while the
 * stack animates it away, so `left` also keeps a done save or removal done.
 */
const useLeaveOnce = () => {
  const { replace } = useNavigate();
  const left = useRef(false);
  const leave = useCallback(
    (to: Destination): boolean => {
      if (left.current) return false;
      left.current = true;
      replace(to);
      return true;
    },
    [replace],
  );
  return { left, leave };
};

/**
 * Adds a listing, or edits `existing`. The price is in one of the display
 * units enabled in Settings, bitcoin stored as sats; zero makes the listing
 * free and no price leaves it to be agreed.
 */
function ListingForm({
  existing,
  exit: { left, leave },
  onRemoving,
}: {
  readonly existing: ListingRecord | null;
  readonly exit: ReturnType<typeof useLeaveOnce>;
  /** Told whether this form is removing `existing`, before the row goes. */
  readonly onRemoving?: (removing: boolean) => void;
}) {
  const sideTarget = useTourTarget("listing-side");
  const audienceTarget = useTourTarget("listing-audience");
  const { lang, t } = useTranslation();
  const { displayCurrency } = useDisplayAmounts();
  const allowedDisplayCurrencies = useAtomValue(allowedDisplayCurrenciesAtom);
  const repository = useListingsRepository();
  const ownPubkey = useAtomValue(currentPubkeyAtom);
  const { groupNames, groupCounts } = useAtomValue(contactGroupsAtom);
  const enabledUnits = useMemo(
    () => listingPriceUnits(allowedDisplayCurrencies),
    [allowedDisplayCurrencies],
  );
  // The form takes the stored row once; a sync while the user types must not reset the fields.
  const [initial] = useState((): FormInitial => {
    if (existing === null)
      return {
        side: "offer",
        audience: { kind: "contacts" },
        title: "",
        description: "",
        unit: "",
        amount: "",
        currency: defaultListingUnit(displayCurrency, enabledUnits),
      };
    const price = listingPriceInput(
      existing.amount,
      existing.currency,
      enabledUnits,
    );
    const listing = listingOfRecord(existing);
    const byAgreement =
      listing !== null && listingPriceKind(listing) === "by-agreement";
    return {
      side: isSide(existing.side) ? existing.side : "offer",
      audience: listingAudienceOfRecord(existing),
      title: existing.title,
      description: existing.description ?? "",
      unit: existing.unit,
      amount: byAgreement ? "" : price.amount,
      currency: price.unit,
    };
  });
  const [side, setSide] = useState<ListingSide>(initial.side);
  const [audienceKind, setAudienceKind] = useState<AudienceKind>(
    initial.audience?.kind ?? "contacts",
  );
  const [group, setGroup] = useState<string | null>(
    initial.audience?.kind === "group" ? initial.audience.group : null,
  );
  // An edit saves the stored audience back unchanged, even one this release cannot read, until the user picks another.
  const [audienceChanged, setAudienceChanged] = useState(false);
  // An edited listing keeps its group even when no contact is in it any more.
  const groupChoices =
    group !== null && !groupNames.includes(group)
      ? [...groupNames, group]
      : groupNames;
  const chosenGroup = group ?? groupNames[0] ?? null;
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description);
  const [amount, setAmount] = useState(initial.amount);
  const [unit, setUnit] = useState(initial.unit);
  const [currency, setCurrency] = useState(initial.currency);
  const storedImage = useMemo(
    () => (existing ? (listingOfRecord(existing)?.image ?? null) : null),
    [existing],
  );
  const [keepsStoredImage, setKeepsStoredImage] = useState(true);
  const image = keepsStoredImage ? storedImage : null;
  const nsec = useAtomValue(currentNsecAtom);
  const [pickedImage, setPickedImage] = useState<StagedFile | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  // The picked file's local copy goes when it is replaced, removed or the form closes.
  const pickedRef = useRef<StagedFile | null>(null);
  const replacePickedImage = useCallback((next: StagedFile | null) => {
    if (pickedRef.current !== null && pickedRef.current !== next)
      releaseStagedFile(pickedRef.current);
    pickedRef.current = next;
    setPickedImage(next);
  }, []);
  useEffect(
    () => () => {
      if (pickedRef.current !== null) releaseStagedFile(pickedRef.current);
    },
    [],
  );
  const [error, setError] = useState<string | null>(null);
  // Add is disabled with gaps; pressing it anyway marks them, and until then an empty form is not an error.
  const [attempted, setAttempted] = useState(false);

  // Tapping the unit cycles through the enabled display units; an edited listing's own currency stays available when Settings no longer list it.
  const currencyChoices = enabledUnits.includes(currency)
    ? enabledUnits
    : [...enabledUnits, currency];
  const nextCurrency = () => {
    const index = currencyChoices.indexOf(currency);
    const next = currencyChoices[(index + 1) % currencyChoices.length];
    if (next === undefined) return;
    setCurrency(next);
    setAmount(filterListingAmountInput(amount, next));
  };

  // Without a typed price the listing is stored as zero, flagged to be agreed.
  const priceByAgreement = amount.trim().length === 0;
  const normalizedAmount = priceByAgreement
    ? "0"
    : normalizeListingAmount(amount, currency);
  const titleMissing = title.trim().length === 0;
  const unitMissing = unit.trim().length === 0;
  const amountInvalid = normalizedAmount === null;
  const groupMissing = audienceKind === "group" && chosenGroup === null;
  const canSave =
    !titleMissing && !unitMissing && !amountInvalid && !groupMissing;
  const audience: ListingAudience =
    audienceKind === "group"
      ? { kind: "group", group: chosenGroup ?? "" }
      : { kind: audienceKind };
  const fieldError = (missing: boolean, key: I18nKey): string | undefined =>
    attempted && missing ? t(key) : undefined;
  const photo = usePickFiles(
    { title: t("listingImageAdd"), multiple: false, accept: "images" },
    useCallback(
      (files: ReadonlyArray<StagedFile>) => {
        const [file] = files;
        if (file === undefined) return;
        const rejection = file.type.startsWith("image/")
          ? getChatAttachmentRejection(file)
          : "chatAttachmentUnsupported";
        setError(rejection ? t(rejection) : null);
        if (rejection) releaseStagedFile(file);
        else replacePickedImage(file);
      },
      [replacePickedImage, t],
    ),
  );

  /** The `image` column to write: a fresh upload, null to clear, or undefined to leave it as it is. */
  const imageColumn = async (): Promise<string | null | undefined> => {
    if (pickedImage === null)
      return storedImage !== null && !keepsStoredImage ? null : undefined;
    const secretKey = nsec ? identityFromNsec(nsec)?.secretKey : undefined;
    if (!secretKey) throw new Error("listing-image-no-identity");
    const uploaded = await uploadStagedFile(pickedImage, {
      privateKey: secretKey,
    });
    reportAppLog({
      tag: "listings.imageUploaded",
      summary: "Listing photo uploaded",
      payload: {
        fileType: uploaded.fileType,
        encryptedSize: uploaded.encryptedSize,
        width: uploaded.width,
        height: uploaded.height,
      },
    });
    return encodeListingImage(uploaded);
  };

  const save = useSingleFlight(async () => {
    if (left.current || !canSave || normalizedAmount === null) return;
    setError(null);
    const trimmedDescription = description.trim();
    const descriptionValue = trimmedDescription || null;
    const audienceValue = listingAudienceColumn(audience);
    let imageValue: string | null | undefined;
    setUploadingImage(pickedImage !== null);
    try {
      imageValue = await imageColumn();
    } catch (cause) {
      reportAppLog({
        tag: "listings.imageUploadFailed",
        summary: "Listing photo could not be uploaded",
        payload: { error: getUnknownErrorMessage(cause, "unknown") },
      });
      setError(t("listingImageUploadFailed"));
      return;
    } finally {
      setUploadingImage(false);
    }
    const columns = {
      side,
      title: title.trim(),
      amount: normalizedAmount,
      currency: listingWireCurrency(currency),
      unit: unit.trim(),
      ...(imageValue === undefined ? {} : { image: imageValue }),
    };
    const priceByAgreementValue = priceByAgreement ? true : null;
    const outcome = await runWrite(
      existing
        ? repository.update(existing.id, {
            ...columns,
            description: descriptionValue,
            priceByAgreement: priceByAgreementValue,
            ...(audienceChanged ? { audience: audienceValue } : {}),
          })
        : repository.insert({
            id: createId<"Listing">(),
            createdAtSec: nowSeconds(),
            ...columns,
            ...(descriptionValue === null
              ? {}
              : { description: descriptionValue }),
            ...(priceByAgreementValue === null
              ? {}
              : { priceByAgreement: priceByAgreementValue }),
            ...(audienceValue === null ? {} : { audience: audienceValue }),
          }),
    );
    if (!outcome.ok) {
      setError(outcome.error);
      return;
    }
    // Uploaded and stored, so the picker's copy is no longer needed while the form leaves.
    if (pickedRef.current !== null) releaseStagedFile(pickedRef.current);
    pickedRef.current = null;
    reportAppLog({
      tag: existing ? "listings.edited" : "listings.added",
      summary: `Listing ${existing ? "edited" : "added"}: ${side}`,
      payload: {
        side,
        currency,
        hasImage: pickedImage !== null || image !== null,
        audience: audience.kind,
      },
    });
    leave(
      existing && ownPubkey
        ? {
            kind: "listing",
            id: { author: ownPubkey, listingId: existing.id },
          }
        : { kind: "listings" },
    );
  });

  const remove = useSingleFlight(async () => {
    if (left.current || !existing) return;
    onRemoving?.(true);
    const outcome = await runWrite(repository.remove(existing.id));
    if (!outcome.ok) {
      onRemoving?.(false);
      setError(outcome.error);
      return;
    }
    reportAppLog({
      tag: "listings.removed",
      summary: "Listing removed",
      payload: {},
    });
    leave({ kind: "listings" });
  });
  const removeAction = useArmedAction(t("deleteArmedHint"));
  const busy = save.busy || remove.busy;

  return (
    <Stack gap="$lg" width="100%" maxWidth="$form" alignSelf="center">
      <Stack ref={sideTarget}>
        <SegmentedControl
          accessibilityLabel={t("listingSide")}
          value={side}
          options={LISTING_SIDES.map((value) => ({
            value,
            label: t(SIDE_KEYS[value]),
          }))}
          onValueChange={setSide}
        />
      </Stack>
      <TextField
        label={t("listingTitle")}
        placeholder={t("listingTitlePlaceholder")}
        value={title}
        onChangeText={setTitle}
        maxLength={120}
        error={fieldError(titleMissing, "listingTitleMissing")}
        testID="listing-title"
      />
      <TextField
        multiline
        label={t("listingDescription")}
        placeholder={t("listingDescriptionPlaceholder")}
        value={description}
        onChangeText={setDescription}
        maxLength={LISTING_DESCRIPTION_MAX_LENGTH}
        testID="listing-description"
      />
      <Row
        gap="$sm"
        alignItems="flex-start"
        $compact={{ flexDirection: "column", alignItems: "stretch" }}
      >
        <Stack
          flex={1}
          minWidth={0}
          $compact={{ flexGrow: 0, flexShrink: 0, flexBasis: "auto" }}
        >
          <TextField
            label={t("listingPrice")}
            placeholder={t("listingPriceByAgreement")}
            inputMode={
              listingFractionDigits(currency) > 0 ? "decimal" : "numeric"
            }
            value={amount}
            onChangeText={(text) =>
              setAmount(filterListingAmountInput(text, currency))
            }
            error={fieldError(amountInvalid, "listingPriceInvalid")}
            trailing={
              <Button
                variant="ghost"
                size="sm"
                onPress={nextCurrency}
                disabled={currencyChoices.length < 2}
                tooltip={t("listingCurrency")}
                aria-label={`${t("listingCurrency")}: ${listingCurrencyLabel(currency, lang)}`}
                testID="listing-currency"
              >
                {listingCurrencyLabel(currency, lang)}
              </Button>
            }
            testID="listing-amount"
          />
        </Stack>
        <Stack
          flex={1}
          minWidth={0}
          $compact={{ flexGrow: 0, flexShrink: 0, flexBasis: "auto" }}
        >
          <TextField
            label={t("listingUnit")}
            placeholder={t("listingUnitPlaceholder")}
            value={unit}
            onChangeText={setUnit}
            maxLength={40}
            error={fieldError(unitMissing, "listingUnitMissing")}
            testID="listing-unit"
          />
        </Stack>
      </Row>
      <Stack gap="$sm" ref={audienceTarget}>
        <Text variant="label">{t("listingAudience")}</Text>
        <SegmentedControl
          accessibilityLabel={t("listingAudience")}
          value={audienceKind}
          options={LISTING_AUDIENCE_KINDS.map((value) => ({
            value,
            label: t(AUDIENCE_KEYS[value].label),
          }))}
          onValueChange={(next) => {
            setAudienceKind(next);
            setAudienceChanged(true);
          }}
        />
        {audienceKind === "group" && chosenGroup !== null ? (
          <SelectField
            label={t("listingAudienceGroupPick")}
            value={chosenGroup}
            options={groupChoices.map((name) => ({
              value: name,
              label: contactGroupLabel(name, groupCounts),
            }))}
            onValueChange={(next) => {
              setGroup(next);
              setAudienceChanged(true);
            }}
          />
        ) : null}
        <Text
          variant="caption"
          color={groupMissing ? "$dangerText" : "$colorMuted"}
          testID="listing-audience-hint"
        >
          {t(
            groupMissing
              ? "listingAudienceNoGroups"
              : AUDIENCE_KEYS[audienceKind].hint,
          )}
        </Text>
      </Stack>
      {photo.sheet}
      {pickedImage !== null || image ? (
        <Stack gap="$sm">
          {pickedImage?.previewUri ? (
            <PickedListingImage
              uri={pickedImage.previewUri}
              label={t("listingImage")}
            />
          ) : image ? (
            <ListingImage source={image} label={t("listingImage")} />
          ) : null}
          <Row gap="$sm">
            <Button
              variant="secondary"
              size="sm"
              icon="ImagePlus"
              disabled={busy}
              onPress={photo.pick}
              testID="listing-image-replace"
            >
              {t("listingImageReplace")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon="Trash2"
              disabled={busy}
              onPress={() => {
                replacePickedImage(null);
                setKeepsStoredImage(false);
              }}
              testID="listing-image-remove"
            >
              {t("listingImageRemove")}
            </Button>
          </Row>
        </Stack>
      ) : (
        <Button
          variant="secondary"
          icon="ImagePlus"
          disabled={busy}
          onPress={photo.pick}
          testID="listing-image-add"
        >
          {t("listingImageAdd")}
        </Button>
      )}
      {error ? (
        <Text variant="caption" color="$dangerText">
          {error}
        </Text>
      ) : null}
      <Button
        icon="Check"
        disabled={!canSave || busy}
        loading={save.busy}
        onDisabledPress={() => setAttempted(true)}
        onPress={() => void save.run()}
        testID="listing-save"
      >
        {uploadingImage
          ? t("listingImageUploading")
          : t(existing ? "listingSave" : "listingAdd")}
      </Button>
      {existing ? (
        <Button
          variant={removeAction.armed ? "danger" : "ghost"}
          icon="Trash2"
          disabled={busy}
          loading={remove.busy}
          onPress={() => removeAction.confirm(() => void remove.run())}
          testID="listing-remove"
        >
          {t("listingRemove")}
        </Button>
      ) : null}
    </Stack>
  );
}

/** A new listing. */
export function ListingNewScreen() {
  const route = useRoute("listingNew");
  const exit = useLeaveOnce();
  if (route === null) return null;
  return (
    <AppScreen route={route}>
      <ListingForm existing={null} exit={exit} />
    </AppScreen>
  );
}

/** One of the user's listings, edited in place or removed. */
export function ListingEditScreen() {
  const { t } = useTranslation();
  const route = useRoute("listingEdit");
  const record = useRouteItem(
    "listingEdit",
    "id",
    useAtomValue(listingRecordsAtom),
    idOf,
  );
  const exit = useLeaveOnce();
  const { leave } = exit;
  const setStatus = useSetStatus();
  // Once shown, the form leaves on its own after its own removal; a listing never found sends the user up.
  const [shown, setShown] = useState(false);
  const [removingHere, setRemovingHere] = useState(false);
  if (record._tag === "Found" && !shown) setShown(true);
  const removedElsewhere = record._tag === "NotFound" && shown && !removingHere;
  useEffect(() => {
    if (removedElsewhere && leave({ kind: "listings" }))
      setStatus(t("listingNotFound"));
  }, [leave, removedElsewhere, setStatus, t]);
  if (record._tag === "NotFound" && shown) return null;
  if (route === null || record._tag === "NotFound")
    return (
      <Redirect
        href={routePath((route && upOf(route)) ?? { kind: "listings" })}
      />
    );
  return (
    <AppScreen route={route}>
      {record._tag === "Loading" ? (
        <LoadingState label={t("loading")} />
      ) : (
        <ListingForm
          key={record.value.id}
          existing={record.value}
          exit={exit}
          onRemoving={setRemovingHere}
        />
      )}
    </AppScreen>
  );
}
