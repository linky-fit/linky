import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { encodeNpub, parsePubkey, type Pubkey } from "@linky-fit/linkstr";
import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { type ReportTarget } from "@linky-fit/linky-core/lib/contactReports";
import {
  moderationTargetAtom,
  useModeration,
} from "@linky-fit/linky-core/react/contacts/useModeration";
import {
  useDismissReport,
  useReporterNames,
} from "@linky-fit/linky-core/react/contacts/useReports";
import { useNpubMessageContactInfo } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import {
  useSetStatus,
  useTranslation,
} from "@linky-fit/linky-core/react/shell";
import { ownReportsAtom } from "@linky-fit/linky-core/state/contacts/reports";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import {
  Button,
  Dialog,
  IconButton,
  Notice,
  Stack,
  Text,
  Icon,
  Row,
  Sheet,
  Pressable,
} from "@linky-fit/ui";
import { useAllPeerListings } from "@linky-fit/linky-core/react/collaboration/useCollaboration";
import { useState } from "react";
import { useNavigate } from "../navigation/navigate";

export function SafetyButton({
  peer,
  compact = false,
  label,
  onOpen,
}: {
  peer: string | null;
  compact?: boolean;
  label?: string;
  onOpen?: () => void;
}) {
  const open = useAtomSet(moderationTargetAtom);
  const { t } = useTranslation();
  const me = useAtomValue(currentPubkeyAtom);
  const author = peer ? parsePubkey(peer) : null;
  if (!author || author === me) return null;
  const press = () => {
    onOpen?.();
    open({ author });
  };
  return compact ? (
    <IconButton
      size="sm"
      variant="ghost"
      icon="ShieldAlert"
      accessibilityLabel={t("blockOrReport")}
      onPress={press}
      testID="peer-safety"
    />
  ) : (
    <Button
      variant="ghost"
      icon="ShieldAlert"
      onPress={press}
      testID="peer-safety"
    >
      {label ?? t("blockOrReport")}
    </Button>
  );
}

export function ChatReportWarning({
  author,
  names,
}: {
  author: Pubkey;
  names: readonly string[];
}) {
  const { t } = useTranslation();
  const open = useAtomSet(moderationTargetAtom);
  const dismiss = useDismissReport();
  const [expanded, setExpanded] = useState(false);
  const title = t("chatReportedBy").replace("{name}", () => names[0] ?? "");
  const more = names.length > 1 || title.length > 31;
  const summary = (
    <Stack gap="$xs" flexShrink={1}>
      <Row gap="$xs">
        <Text
          flexShrink={1}
          bold
          variant="label"
          color="$warningText"
          {...(more ? { numberOfLines: 1 } : {})}
        >
          {title}
        </Text>
        {names.length > 1 ? (
          <Text variant="label" color="$warningText">
            +{names.length - 1}
          </Text>
        ) : null}
        {more ? (
          <Icon size="sm" name="ChevronRight" color="$warningText" />
        ) : null}
      </Row>
      <Text variant="label" fontWeight="$regular" color="$colorSubtle">
        {t("reportedCaution")}
      </Text>
    </Stack>
  );
  return (
    <Stack paddingHorizontal="$lg" paddingVertical="$sm" testID="peer-warning">
      <Stack
        backgroundColor="$surface"
        borderRadius="$card"
        gap="$sm"
        padding="$lg"
        role="status"
      >
        <Row alignItems="flex-start" gap="$md">
          <Stack
            backgroundColor="$warningSoft"
            borderRadius="$pill"
            padding="$sm"
          >
            <Icon name="ShieldAlert" color="$warningText" />
          </Stack>
          <Stack flex={1} gap="$xs">
            {more ? (
              <Pressable
                aria-label={t("showReporters")}
                onPress={() => setExpanded(true)}
              >
                {summary}
              </Pressable>
            ) : (
              summary
            )}
            <Button
              alignSelf="flex-start"
              marginTop="$xs"
              borderRadius="$pill"
              variant="secondary"
              icon="Ban"
              onPress={() => open({ author })}
            >
              {t("blockContact")}
            </Button>
          </Stack>
          <IconButton
            icon="X"
            size="sm"
            fullTouchTarget
            accessibilityLabel={t("dismissWarning")}
            onPress={() => dismiss({ author })}
          />
        </Row>
      </Stack>
      <Sheet
        open={expanded}
        title={t("reportedPeer")}
        onOpenChange={setExpanded}
      >
        {names.map((name, index) => (
          <Text key={index}>{name}</Text>
        ))}
      </Sheet>
    </Stack>
  );
}

export function ReportWarning({
  peer,
  listingId,
  onBlock,
}: {
  peer: string | null;
  listingId?: string;
  onBlock?: () => void;
}) {
  const author = peer ? parsePubkey(peer) : null;
  if (!author) return null;
  return (
    <Warning
      onBlock={onBlock}
      target={listingId ? { author, listingId } : { author }}
    />
  );
}

function Warning({
  target,
  onBlock,
}: {
  target: ReportTarget;
  onBlock: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const names = useReporterNames(target);
  const dismiss = useDismissReport();
  const open = useAtomSet(moderationTargetAtom);
  if (!names) return null;
  const listing = !!target.listingId;
  return (
    <Stack testID={listing ? "listing-warning" : "peer-warning"} gap="$sm">
      <Notice
        tone="warning"
        icon="ShieldAlert"
        title={t(listing ? "reportedListing" : "reportedPeer")}
        description={
          <Stack gap="$xs">
            <Text variant="label">{names.join(", ")}</Text>
            {!listing ? (
              <Text variant="caption">{t("reportedCaution")}</Text>
            ) : null}
          </Stack>
        }
        action={
          listing
            ? undefined
            : {
                label: t("blockContact"),
                onPress: () => {
                  onBlock?.();
                  open(target);
                },
              }
        }
        dismiss={
          listing
            ? undefined
            : { label: t("dismissWarning"), onPress: () => dismiss(target) }
        }
      />
    </Stack>
  );
}

export function ModerationHost() {
  const target = useAtomValue(moderationTargetAtom);
  return target ? <ModerationDialog target={target} /> : null;
}

function ModerationDialog({ target }: { target: ReportTarget }) {
  const { t } = useTranslation();
  const open = useAtomSet(moderationTargetAtom);
  const status = useSetStatus();
  const { openTab } = useNavigate();
  const { act, previous, ready } = useModeration(target);
  const [busy, setBusy] = useState(false);
  const blocked = useAtomValue(blockListAtom).includes(target.author);
  const info = useNpubMessageContactInfo();
  const npub = encodeNpub(target.author);
  const name = info(npub)?.displayName;
  const listing = !!target.listingId;
  const title = useAllPeerListings().find(
    (entry) =>
      entry.author === target.author && entry.listing.id === target.listingId,
  )?.listing.title;
  const confirm = async (action: "block" | "report" | "withdraw") => {
    setBusy(true);
    const result = await act(action);
    setBusy(false);
    if (!result) return;
    if (!result.ok) {
      reportAppLog({
        tag: "moderation.failed",
        summary: `${action} · ${listing ? "listing" : "person"} failed`,
        payload: { action, error: result.error },
      });
      status(
        t(
          action === "block" && !listing
            ? "contactBlockFailed"
            : "reportUpdateFailed",
        ),
      );
      return;
    }
    open(null);
    if (!listing && action !== "withdraw") openTab("contacts");
    status(
      t(
        action === "withdraw"
          ? "reportWithdrawn"
          : action === "report"
            ? "reportSaved"
            : "contactBlocked",
      ),
    );
  };
  return (
    <Dialog
      open
      title={t(
        previous
          ? "withdrawReport"
          : listing
            ? "reportListing"
            : "blockOrReport",
      )}
      onOpenChange={(v) => {
        if (!v && !busy) open(null);
      }}
      closeLabel={t("close")}
      testID="moderation-dialog"
    >
      <Stack gap="$md">
        <Stack gap="$xs">
          <Text variant="label">
            {listing
              ? (title ??
                t("listingDetailTitle") + " · " + target.listingId?.slice(0, 8))
              : name}
          </Text>
          <Text variant="caption" color="$colorMuted">
            {listing && name ? name + " · " : ""}
            {formatShortNpub(npub)}
          </Text>
        </Stack>
        <Text>
          {t(
            previous
              ? "withdrawHint"
              : listing
                ? "reportListingHint"
                : "reportPeerHint",
          )}
        </Text>
        {!previous ? (
          <Text variant="caption" color="$colorMuted">
            {t("reportAudience")}
          </Text>
        ) : null}
        <Button
          icon={previous ? "X" : "Flag"}
          variant={previous ? "secondary" : "danger"}
          loading={busy}
          disabled={!ready || busy}
          onPress={() => void confirm(previous ? "withdraw" : "report")}
          testID="confirm-report"
        >
          {t(
            previous
              ? "withdrawReport"
              : listing
                ? "reportListing"
                : "blockAndReport",
          )}
        </Button>
        {!listing && !blocked ? (
          <Button
            variant="secondary"
            icon="Ban"
            disabled={!ready || busy}
            testID="block-only"
            onPress={() => void confirm("block")}
          >
            {t("blockOnly")}
          </Button>
        ) : null}
        <Button variant="ghost" disabled={busy} onPress={() => open(null)}>
          {t("cancel")}
        </Button>
      </Stack>
    </Dialog>
  );
}

export function ListingReportButton({
  author,
  listingId,
}: {
  author: Pubkey;
  listingId: string;
}) {
  const { t } = useTranslation();
  const open = useAtomSet(moderationTargetAtom);
  const reported = useAtomValue(ownReportsAtom)?.some(
    (r) => r.author === author && r.listingId === listingId,
  );
  return (
    <Button
      icon="Flag"
      variant="ghost"
      testID="listing-report"
      onPress={() => open({ author, listingId })}
    >
      {t(reported ? "withdrawReport" : "reportListing")}
    </Button>
  );
}
