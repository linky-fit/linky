import { useCallback } from "react";
import * as Cmd from "../../state/contacts/commands";
import { currentNpubAtom } from "../../state/session/session";
import { normalizeNpubIdentifier as norm } from "../../utils/nostrNpub";
import { useAsyncAtom, useRegistry } from "../helpers";
import { useSetStatus, useTranslation } from "../shell";

export const useSaveNpubContact = () => {
  const [r, st, { t }] = [useRegistry(), useSetStatus(), useTranslation()];
  const save = useAsyncAtom(Cmd.saveNpubContactAtom);
  return useCallback(
    (raw: string, onFail?: () => void): Cmd.SavedNpubContact | null => {
      if (!save) return null;
      const npub = norm(raw);
      if (npub && npub === norm(r.get(currentNpubAtom) ?? ""))
        return (st(t("contactIsYou")), null);
      return save(raw, (e) => (st(`${t("errorPrefix")}: ${e}`), onFail?.()));
    },
    [r, save, st, t],
  );
};
