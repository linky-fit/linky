import type { AtomRegistry } from "@linky-fit/linkstr-react";
import { signerPermission, type SignerRequest } from "@linky-fit/linkstr";
import { Atom } from "effect/reactivity";
import { reportAppLog } from "../../inspector/appLog";
import { allowConnectedApp, connectedAppOf, removeConnectedApp } from "./store";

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
  readonly settle: (allowed: boolean) => void;
}

/** Every waiting request, oldest first; the dialog shows the first. */
export const signerPromptsAtom = Atom.keepAlive(
  Atom.make<ReadonlyArray<SignerPrompt>>([]),
);

let nextKey = 0;

const settlePrompts = (
  registry: AtomRegistry.AtomRegistry,
  matches: (prompt: SignerPrompt) => boolean,
  allowed: boolean,
): void => {
  const prompts = registry.get(signerPromptsAtom);
  const settled = prompts.filter(matches);
  if (settled.length === 0) return;
  registry.set(
    signerPromptsAtom,
    prompts.filter((prompt) => !matches(prompt)),
  );
  for (const prompt of settled) prompt.settle(allowed);
};

/** Refuses whatever the app still waits for. */
export const dropSignerPrompts = (
  registry: AtomRegistry.AtomRegistry,
  appId: string,
): void => settlePrompts(registry, (prompt) => prompt.appId === appId, false);

/** True when a permission or the user allows the request. */
export const authorizeSignerRequest = (
  registry: AtomRegistry.AtomRegistry,
  appId: string,
  request: SignerRequest,
): Promise<boolean> => {
  const app = connectedAppOf(registry, appId);
  if (app === undefined) return Promise.resolve(false);
  const permission = signerPermission(request);
  if (app.permissions.includes(permission)) return Promise.resolve(true);
  const prompts = registry.get(signerPromptsAtom);
  if (prompts.filter((prompt) => prompt.appId === appId).length >= MAX_PROMPTS)
    return Promise.resolve(false);
  return new Promise((resolve) => {
    const key = nextKey++;
    const expiry = setTimeout(
      () => settlePrompts(registry, (prompt) => prompt.key === key, false),
      PROMPT_LIFETIME_MS,
    );
    const settle = (allowed: boolean) => {
      clearTimeout(expiry);
      resolve(allowed);
    };
    registry.set(signerPromptsAtom, [
      ...prompts,
      { key, appId, permission, request, settle },
    ]);
  });
};

export type SignerAnswer = "once" | "always" | "reject" | "disconnect";

/** False when storage refused the disconnect or the permission; the request is answered all the same. */
export const answerSignerPrompt = (
  registry: AtomRegistry.AtomRegistry,
  { appId, key, permission }: SignerPrompt,
  answer: SignerAnswer,
): boolean => {
  reportAppLog({
    tag: "connectedApps.answered",
    summary: `Answered a connected app's ${permission} request: ${answer}`,
    links: { pubkey: connectedAppOf(registry, appId)?.clientPubkey ?? [] },
    payload: { permission, answer },
  });
  if (answer === "disconnect") {
    const removed = removeConnectedApp(registry, appId, "user");
    dropSignerPrompts(registry, appId);
    return removed;
  }
  const saved =
    answer !== "always" || allowConnectedApp(registry, appId, permission);
  settlePrompts(
    registry,
    answer === "once" || !saved
      ? (prompt) => prompt.key === key
      : (prompt) => prompt.appId === appId && prompt.permission === permission,
    answer !== "reject",
  );
  return saved;
};
