import { deriveNostrKeysFromSlip39 } from "@linky-fit/linky-core/utils/slip39Nostr";

interface PasswordCredentialCtor {
  new (data: { id: string; name?: string; password: string }): Credential;
}
export type PasswordManagerSaveResult = "failed" | "saved" | "unsupported";
const isCtor = (v: unknown): v is PasswordCredentialCtor =>
  typeof v === "function";

export const triggerPasswordManagerSeedSave = async ({
  displayName,
  password,
}: {
  displayName: string;
  password: string;
}): Promise<PasswordManagerSaveResult> => {
  const Ctor = Reflect.get(globalThis, "PasswordCredential");
  if (
    typeof window === "undefined" ||
    typeof navigator === "undefined" ||
    globalThis.isSecureContext !== true ||
    !isCtor(Ctor) ||
    !navigator.credentials?.store
  )
    return "unsupported";
  const pw = password.trim();
  const name = displayName.trim();
  if (!pw) return "failed";
  try {
    const id = await deriveNostrKeysFromSlip39(pw);
    if (!id) return "failed";
    await navigator.credentials.store(
      new Ctor({
        id: `linky.seed:${id.npub}`,
        ...(name ? { name } : {}),
        password: pw,
      }),
    );
    return "saved";
  } catch {
    return "failed";
  }
};

export const saveSeedInPasswordManager = triggerPasswordManagerSeedSave;
