import { isLightningAddress } from "@linky-fit/linkshu";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Translate } from "../../i18n/index";
import type { ContactNewStep } from "../../types/appTypes";
import { useLatest } from "../useLatest";
import type { ContactSearchCandidate as Cand } from "./useContactCandidates";
import type { ContactSearchResult as Res } from "./useContactEditor";

type State = {
  busy: boolean;
  err: string | null;
  manual: string | null;
  res: { contacts: Cand[]; query: string } | null;
};
type Opts = {
  readonly query: string;
  readonly searchNewContact: (
    q?: string,
    onP?: (r: Res) => void,
  ) => Promise<Res>;
  readonly step: ContactNewStep;
  readonly t: Translate;
};
const IDLE: State = { busy: false, err: null, manual: null, res: null };
export const useContactSearch = (p: Opts) => {
  const [st, setSt] = useState<State>(IDLE);
  const m = useRef({ last: "", q: "", seq: 0 });
  const q = p.query.trim();
  const deps = useLatest({ search: p.searchNewContact, q, t: p.t });
  useEffect(() => void (m.current.q = q), [q]);
  const patch = useCallback(
    (u: Partial<State>) => setSt((c) => ({ ...c, ...u })),
    [],
  );
  const clearSearchFeedback = () =>
    patch({ err: null, manual: null, res: null });
  const runSearch = useCallback(
    async (query = deps.current.q, opts?: { silentEmpty?: boolean }) => {
      const text = query.trim();
      const { search, t } = deps.current;
      if (!text)
        return setSt((c) => ({
          ...c,
          err: opts?.silentEmpty ? c.err : t("contactSearchEmpty"),
          manual: null,
          res: null,
        }));
      const seq = ++m.current.seq;
      m.current.last = text;
      setSt({ ...IDLE, busy: true });
      const show = (r: Res) => {
        if (seq === m.current.seq && m.current.q === text && r.kind === "found")
          patch({ manual: null, res: { contacts: r.contacts, query: text } });
      };
      const r = await search(text, show);
      if (seq !== m.current.seq) return;
      if (m.current.q !== text) return patch({ busy: false });
      if (r.kind === "found")
        setSt({ ...IDLE, res: { contacts: r.contacts, query: text } });
      else if (r.kind === "error")
        setSt({
          ...IDLE,
          err: t("nip05ResolveFailed").replace("{identifier}", r.identifier),
        });
      else if (r.kind === "not_found")
        patch({ busy: false, err: null, manual: text });
      else patch({ busy: false });
    },
    [deps, patch],
  );
  useEffect(() => {
    if (p.step !== "search") return;
    if (!q) return patch({ manual: null, res: null });
    if (st.res?.query === q || m.current.last === q) return;
    const id = setTimeout(() => void runSearch(q, { silentEmpty: true }), 900);
    return () => clearTimeout(id);
  }, [p.step, patch, q, runSearch, st.res?.query]);
  const queryTyped = () => ((m.current.last = ""), clearSearchFeedback());
  const searchPasted = (s: string) => ((m.current.q = s), void runSearch(s));
  const isLn = isLightningAddress(q);
  const canCreate =
    Boolean(q) && (isLn || (!st.res && st.manual === q && !st.busy));
  const showLoader =
    Boolean(q) && (st.busy || (!st.res && !st.err && st.manual !== q));
  return {
    canCreateContactFromSearch: canCreate,
    clearSearchFeedback,
    queryIsLightningAddress: isLn,
    queryTyped,
    runSearch,
    searchError: st.err,
    searchPasted,
    searchQuery: q,
    searchResults: st.res,
    showSearchLoader: showLoader,
  };
};
