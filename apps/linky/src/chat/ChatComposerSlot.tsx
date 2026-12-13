import type { Pubkey } from "@linky-fit/linkstr";
import {
  linkstrConfigAtom,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { Notice, Stack } from "@linky-fit/ui";
import { Exit } from "effect";
import { useIsFocused } from "expo-router";
import { useEffect, useState, type ReactNode } from "react";
import { useAppActive } from "../shell/useAppActive";

export function ChatComposerSlot({
  peer,
  children,
}: {
  readonly peer: Pubkey | null;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();
  const focused = useIsFocused();
  const active = useAppActive();
  const ownKey = useAtomValue(currentPubkeyAtom);
  const config = useAtomValue(linkstrConfigAtom);
  const { fetchPeerPreferences } = useLinkstrCommands();
  const [missing, setMissing] = useState<Pubkey | null>(null);

  useEffect(() => {
    if (!focused || !active || !config || !peer || peer === ownKey) return;
    let cancelled = false;
    void fetchPeerPreferences(peer).then((result) => {
      if (!cancelled)
        setMissing(
          Exit.isSuccess(result) && !result.value.dmRelays.length ? peer : null,
        );
    });
    return () => {
      cancelled = true;
    };
  }, [active, config, fetchPeerPreferences, focused, ownKey, peer]);

  if (!peer || missing !== peer) return children;
  return (
    <Stack paddingHorizontal="$xl" paddingVertical="$md">
      <Notice icon="Info" title={t("chatDoesNotAcceptMessages")} />
    </Stack>
  );
}
