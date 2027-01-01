import {
  encodeNpub,
  isRememberableSignerPermission,
  type SignerRequest,
} from "@linky-fit/linkstr";
import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey, Translate } from "@linky-fit/linky-core/i18n/index";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  answerSignerPrompt,
  type SignerAnswer,
  type SignerPrompt,
} from "@linky-fit/linky-core/state/connectedApps/prompts";
import { closeAppConnection } from "@linky-fit/linky-core/state/connectedApps/server";
import { connectedAppsAtom } from "@linky-fit/linky-core/state/connectedApps/store";
import {
  formatDateTime,
  formatShortNpub,
} from "@linky-fit/linky-core/utils/formatting";
import { Button, Card, Dialog, Notice, Stack, Text } from "@linky-fit/ui";
import { useContext, useEffect, useState } from "react";
import { useConnectedAppLabel } from "./useConnectedAppLabel";

const ACTION_BY_KIND: Readonly<Record<number, I18nKey>> = {
  0: "signerActionProfile",
  3: "signerActionFollows",
  4: "signerActionMessage",
  5: "signerActionDelete",
  13: "signerActionMessage",
  1059: "signerActionMessage",
  9734: "signerActionZap",
  10002: "signerActionRelays",
  10050: "signerActionRelays",
  24242: "signerActionUpload",
  30023: "signerActionArticle",
};
/** A tap meant for the last request must not answer the one that replaces it. */
const ARM_DELAY_MS = 600;

const actionOf = (request: SignerRequest, t: Translate): string => {
  if (request.method === "sign_event") {
    const { kind } = request.template;
    const action = ACTION_BY_KIND[kind];
    return action
      ? t(action)
      : t("signerActionEvent").replace("{kind}", String(kind));
  }
  return t(
    request.method.endsWith("_decrypt")
      ? "signerActionDecrypt"
      : "signerActionEncrypt",
  );
};

/** All the user would sign or hand over, as the app sent it, so padding cannot hide a part; a ciphertext says nothing. */
const previewOf = (request: SignerRequest): string => {
  if (request.method === "sign_event") {
    const { content, tags } = request.template;
    return [content, ...tags.map((tag) => JSON.stringify(tag))]
      .filter(Boolean)
      .join("\n");
  }
  return request.method.endsWith("_decrypt") ? "" : request.text;
};

const ignoreDismiss = () => {};

/** One request of a connected app that needs the user's answer. Mount it keyed by the prompt. */
export function SignerPromptDialog({
  prompt,
}: {
  readonly prompt: SignerPrompt;
}) {
  const { lang, t } = useTranslation();
  const setStatus = useSetStatus();
  const registry = useContext(RegistryContext);
  const { detail, name } = useConnectedAppLabel()(
    useAtomValue(connectedAppsAtom).find(({ id }) => id === prompt.appId),
  );
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), ARM_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  const { permission, request } = prompt;
  const answer = (value: SignerAnswer) => async () => {
    const saved = await answerSignerPrompt(registry, prompt, value);
    if (!saved)
      setStatus(
        t(
          value === "always" ? "signerAlwaysNotSaved" : "connectedAppsNotSaved",
        ),
      );
    else if (value === "disconnect") closeAppConnection(registry, prompt.appId);
  };
  const title = actionOf(request, t);
  const preview = previewOf(request);
  const rememberable = isRememberableSignerPermission(permission);
  const warning = !rememberable
    ? "signerPromptSensitiveWarning"
    : permission.endsWith("_decrypt")
      ? "signerPromptDecryptWarning"
      : null;

  return (
    <Dialog
      open
      testID="signer-prompt"
      onOpenChange={ignoreDismiss}
      title={title}
      hideTitle
      actions={
        <>
          <Button
            disabled={!armed}
            onPress={answer("once")}
            testID="signer-prompt-once"
          >
            {t("signerAllowOnce")}
          </Button>
          {rememberable ? (
            <Button
              variant="secondary"
              disabled={!armed}
              onPress={answer("always")}
              testID="signer-prompt-always"
            >
              {t("signerAllowAlways")}
            </Button>
          ) : null}
          <Button
            variant="secondary"
            disabled={!armed}
            onPress={answer("reject")}
            testID="signer-prompt-reject"
          >
            {t("signerReject")}
          </Button>
          <Button
            variant="ghost"
            disabled={!armed}
            onPress={answer("disconnect")}
          >
            {t("connectedAppDisconnect")}
          </Button>
        </>
      }
    >
      <Stack gap="$md">
        <Stack alignItems="center" gap="$xs">
          <Text eyebrow numberOfLines={1}>
            {name}
          </Text>
          <Text variant="caption" color="$colorMuted" numberOfLines={1}>
            {detail}
          </Text>
          <Text variant="heading" textAlign="center">
            {title}
          </Text>
          {"peer" in request ? (
            <Text variant="caption" color="$colorMuted" textAlign="center">
              {t("signerPromptPeer").replace(
                "{peer}",
                formatShortNpub(encodeNpub(request.peer)),
              )}
            </Text>
          ) : (
            <Text variant="caption" color="$colorMuted" textAlign="center">
              {t("signerPromptDated").replace(
                "{date}",
                formatDateTime(request.template.created_at * 1000, lang),
              )}
            </Text>
          )}
        </Stack>
        {preview ? (
          <Card backgroundColor="$surfaceRaised" padding="$md">
            <Text variant="caption" mono wordWrap="break-word">
              {preview}
            </Text>
          </Card>
        ) : null}
        {warning ? (
          <Notice tone="warning" icon="ShieldAlert" title={t(warning)} />
        ) : null}
      </Stack>
    </Dialog>
  );
}
