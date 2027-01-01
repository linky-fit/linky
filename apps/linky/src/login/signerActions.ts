import type { I18nKey, Translate } from "@linky-fit/linky-core/i18n/index";

/** What a connected app may ask for; the user allows or refuses its permissions together. */
export interface SignerAction {
  /** Names one request. */
  readonly request: I18nKey;
  /** Names doing it again and again. */
  readonly label: I18nKey;
  readonly permissions: ReadonlyArray<string>;
}

const signs = (...kinds: ReadonlyArray<number>) =>
  kinds.map((kind) => `sign_event:${kind}`);

export const READ_MESSAGES: SignerAction = {
  request: "signerActionDecrypt",
  label: "connectedAppReadsMessages",
  permissions: ["nip44_decrypt", "nip04_decrypt"],
};

/** The ones every app starts with come first. */
export const PUBLIC_ACTIONS: ReadonlyArray<SignerAction> = [
  {
    request: "signerActionNote",
    label: "connectedAppPosts",
    permissions: signs(1),
  },
  {
    request: "signerActionComment",
    label: "connectedAppComments",
    permissions: signs(1111),
  },
  {
    request: "signerActionReaction",
    label: "connectedAppReacts",
    permissions: signs(7),
  },
  {
    request: "signerActionRepost",
    label: "connectedAppReposts",
    permissions: signs(6, 16),
  },
  {
    request: "signerActionRelayLogin",
    label: "connectedAppLogsInToRelays",
    permissions: signs(22242),
  },
  {
    request: "signerActionArticle",
    label: "connectedAppPublishesArticles",
    permissions: signs(30023),
  },
  {
    request: "signerActionDelete",
    label: "connectedAppDeletesPosts",
    permissions: signs(5),
  },
  {
    request: "signerActionFollows",
    label: "connectedAppChangesFollows",
    permissions: signs(3),
  },
  {
    request: "signerActionUpload",
    label: "connectedAppUploads",
    permissions: signs(24242),
  },
  {
    request: "signerActionZap",
    label: "connectedAppRequestsZaps",
    permissions: signs(9734),
  },
];

export const MESSAGE_ACTIONS: ReadonlyArray<SignerAction> = [
  READ_MESSAGES,
  {
    request: "signerActionMessage",
    label: "connectedAppSendsMessages",
    permissions: signs(4, 13, 1059),
  },
  {
    request: "signerActionEncrypt",
    label: "connectedAppEncrypts",
    permissions: ["nip44_encrypt", "nip04_encrypt"],
  },
];

/** What no grant covers: the permissions `isRememberableSignerPermission` rules out. */
export const ASKED_ACTIONS: ReadonlyArray<SignerAction> = [
  {
    request: "signerActionProfile",
    label: "signerActionProfile",
    permissions: signs(0),
  },
  {
    request: "signerActionRelays",
    label: "signerActionRelays",
    permissions: signs(10002, 10050),
  },
  {
    request: "signerActionNutzaps",
    label: "signerActionNutzaps",
    permissions: signs(10019),
  },
];

const ACTIONS = [...PUBLIC_ACTIONS, ...MESSAGE_ACTIONS, ...ASKED_ACTIONS];

export const signerActionOf = (permission: string): SignerAction | undefined =>
  ACTIONS.find(({ permissions }) => permissions.includes(permission));

const kindOf = (permission: string) => permission.replace("sign_event:", "");

/** Names one request; an event kind Linky has no words for shows its number. */
export const signerRequestLabel = (
  permission: string,
  t: Translate,
): string => {
  const action = signerActionOf(permission);
  return action
    ? t(action.request)
    : t("signerActionEvent").replace("{kind}", kindOf(permission));
};

/** Names the permission for an event kind Linky has no words for. */
export const unnamedKindLabel = (permission: string, t: Translate): string =>
  t("connectedAppKind").replace("{kind}", kindOf(permission));
