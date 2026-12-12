import { bip39MnemonicToSeed } from "@linky-fit/identity";
import { Bip39Seed } from "@linky-fit/linkshu";
import { generateMnemonic, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { Effect } from "effect";
import type { SecretsPort } from "../platform/ports";
import type { SessionSecrets, SignedInSession } from "../platform/session";
const validOf = (m: string | null) => {
  const t = (m ?? "").trim();
  return t && validateMnemonic(t, wordlist) ? t : null;
};
const seedOf = async (m: string) =>
  Bip39Seed.make(await Effect.runPromise(bip39MnemonicToSeed(m)));
export const resolveLinkshuSeed = async (
  session: SignedInSession,
  {
    readCashuMnemonic,
    writeCashuMnemonic,
  }: Pick<SecretsPort, "readCashuMnemonic" | "writeCashuMnemonic">,
): Promise<Bip39Seed | null> => {
  const unreadable = (k: keyof SessionSecrets) =>
    session.degraded && session.unreadable.has(k);
  if (unreadable("cashuMnemonic")) return null;
  const { cashuMnemonic, appMnemonic } = session.secrets;
  const hasCashu = Boolean(cashuMnemonic?.trim());
  const valid =
    validOf(hasCashu ? cashuMnemonic : appMnemonic) ??
    validOf(await readCashuMnemonic());
  if (valid) return seedOf(valid);
  if (!hasCashu && unreadable("appMnemonic")) return null;
  const generated = generateMnemonic(wordlist, 256);
  await writeCashuMnemonic(generated);
  return seedOf(validOf(await readCashuMnemonic()) ?? generated);
};
