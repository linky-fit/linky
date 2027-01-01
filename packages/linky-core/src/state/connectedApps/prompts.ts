import type { AtomRegistry } from "@linky-fit/linkstr-react";
import {
  isSignerPermissionGranted,
  signerPermission,
  type SignerDecision,
  type SignerRequest,
} from "@linky-fit/linkstr";
import { Atom } from "effect/reactivity";
import { reportAppLog } from "../../inspector/appLog";
import {
  connectedAppOf,
  removeConnectedApp,
  setConnectedAppPermissions,
} from "./store";

/** Apps stop waiting for an answer after about this long. */
const PROMPT_LIFETIME_MS = 60_000;
/** Per app; keeps one that floods Linky from filling memory. */
const MAX_PROMPTS = 20;

/** A connected app's request that no permission covers, waiting for the user. */
export interface SignerPrompt {
  /** Unique, so the dialog can tell one request from the next. */
  readonly key: number;
  readonly appId: string;
  readonly permission: string;
  readonly request: SignerRequest;
  readonly settle: (decision: SignerDecision) => void;
}

/** Every waiting request, oldest first; the dialog shows the first. */
export const signerPromptsAtom = Atom.keepAlive(
  Atom.make<ReadonlyArray<SignerPrompt>>([]),
);

let nextKey = 0;

const settlePrompts = (
  registry: AtomRegistry.AtomRegistry,
  matches: (prompt: SignerPrompt) => boolean,
  decision: SignerDecision,
): void => {
  const prompts = registry.get(signerPromptsAtom);
  const settled = prompts.filter(matches);
  if (settled.length === 0) return;
  registry.set(
    signerPromptsAtom,
    prompts.filter((prompt) => !matches(prompt)),
  );
  for (const prompt of settled) prompt.settle(decision);
};

/**
 * Allows what a permission covers and asks the user about the rest. Only their
 * answer refuses: an idle device must not beat an approval on another one.
 */
export const authorizeSignerRequest = (
  registry: AtomRegistry.AtomRegistry,
  appId: string,
  request: SignerRequest,
  signal: AbortSignal,
): Promise<SignerDecision> => {
  const app = connectedAppOf(registry, appId);
  if (app === undefined) return Promise.resolve("ignore");
  const permission = signerPermission(request);
  if (isSignerPermissionGranted(app.permissions, permission))
    return Promise.resolve("allow");
  const prompts = registry.get(signerPromptsAtom);
  if (prompts.filter((prompt) => prompt.appId === appId).length >= MAX_PROMPTS)
    return Promise.resolve("ignore");
  return new Promise((resolve) => {
    const key = nextKey++;
    const ignore = () =>
      settlePrompts(registry, (prompt) => prompt.key === key, "ignore");
    const expiry = setTimeout(ignore, PROMPT_LIFETIME_MS);
    signal.addEventListener("abort", ignore);
    const settle = (decision: SignerDecision) => {
      clearTimeout(expiry);
      resolve(decision);
    };
    registry.set(signerPromptsAtom, [
      ...prompts,
      { key, appId, permission, request, settle },
    ]);
  });
};

export type SignerAnswer = "once" | "always" | "reject" | "disconnect";

/**
 * Answers the request at once. `always` grants `grants` and answers what waits
 * for them. False when storage then refused the disconnect or the grant.
 */
export const answerSignerPrompt = async (
  registry: AtomRegistry.AtomRegistry,
  { appId, key, permission }: SignerPrompt,
  answer: SignerAnswer,
  grants: ReadonlyArray<string> = [permission],
): Promise<boolean> => {
  reportAppLog({
    tag: "connectedApps.answered",
    summary: `Answered a connected app's ${permission} request: ${answer}`,
    links: { pubkey: connectedAppOf(registry, appId)?.clientPubkey ?? [] },
    payload: { permission, answer },
  });
  switch (answer) {
    case "once":
      settlePrompts(registry, (prompt) => prompt.key === key, "allow");
      return true;
    case "always": {
      settlePrompts(registry, (prompt) => prompt.key === key, "allow");
      const saved = await setConnectedAppPermissions(
        registry,
        appId,
        grants,
        true,
      );
      if (saved)
        settlePrompts(
          registry,
          (prompt) =>
            prompt.appId === appId && grants.includes(prompt.permission),
          "allow",
        );
      return saved;
    }
    case "reject":
      settlePrompts(
        registry,
        (prompt) => prompt.appId === appId && prompt.permission === permission,
        "refuse",
      );
      return true;
    case "disconnect":
      settlePrompts(registry, (prompt) => prompt.appId === appId, "refuse");
      return removeConnectedApp(registry, appId, "user");
  }
};
