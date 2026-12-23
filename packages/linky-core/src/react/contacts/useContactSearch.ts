import { isLightningAddress } from "@linky-fit/linkshu";
import React from "react";
import type { Translate } from "../../i18n/index";
import type { ContactNewStep } from "../../types/appTypes";
import type { ContactSearchCandidate } from "./useContactCandidates";
import type { ContactSearchResult } from "./useContactEditor";

interface ContactSearchResults {
  contacts: ContactSearchCandidate[];
  query: string;
}

/** Typing pauses this long before the query is looked up. */
const SEARCH_DELAY_MS = 400;

/**
 * The new-contact search over `query`: looked up once typing pauses, or at
 * once on Enter or paste, showing only the answer to the query on screen.
 */
export const useContactSearch = ({
  query: rawQuery,
  searchNewContact,
  step,
  t,
}: {
  readonly query: string;
  readonly searchNewContact: (
    query?: string,
    onProgress?: (result: ContactSearchResult) => void,
  ) => Promise<ContactSearchResult>;
  readonly step: ContactNewStep;
  readonly t: Translate;
}) => {
  const [searchError, setSearchError] = React.useState<string | null>(null);
  const [searchIsBusy, setSearchIsBusy] = React.useState(false);
  const [searchResults, setSearchResults] =
    React.useState<ContactSearchResults | null>(null);
  const [manualCreateQuery, setManualCreateQuery] = React.useState<
    string | null
  >(null);
  const lastSearchedQueryRef = React.useRef("");
  const searchQueryRef = React.useRef("");
  const searchRequestSeqRef = React.useRef(0);

  const searchQuery = rawQuery.trim();

  React.useEffect(() => {
    searchQueryRef.current = searchQuery;
  }, [searchQuery]);

  const clearSearchFeedback = React.useCallback(() => {
    setSearchError(null);
    setSearchResults(null);
    setManualCreateQuery(null);
  }, []);

  const runSearch = React.useCallback(
    async (query = searchQuery, options?: { silentEmpty?: boolean }) => {
      const queryText = query.trim();
      if (!queryText) {
        if (!options?.silentEmpty) {
          setSearchError(t("contactSearchEmpty"));
        }
        setSearchResults(null);
        setManualCreateQuery(null);
        return;
      }

      const requestSeq = searchRequestSeqRef.current + 1;
      searchRequestSeqRef.current = requestSeq;
      lastSearchedQueryRef.current = queryText;
      setSearchIsBusy(true);
      clearSearchFeedback();
      const isCurrentRequest = () =>
        requestSeq === searchRequestSeqRef.current &&
        searchQueryRef.current === queryText;
      const showFound = (result: ContactSearchResult) => {
        if (!isCurrentRequest() || result.kind !== "found") return;
        setManualCreateQuery(null);
        setSearchResults({ contacts: result.contacts, query: queryText });
      };
      const result = await searchNewContact(queryText, showFound);

      if (requestSeq !== searchRequestSeqRef.current) return;
      setSearchIsBusy(false);
      if (searchQueryRef.current !== queryText) return;

      if (result.kind === "found") {
        showFound(result);
        return;
      }

      if (result.kind === "error") {
        setManualCreateQuery(null);
        setSearchError(
          t("nip05ResolveFailed").replace("{identifier}", result.identifier),
        );
        return;
      }

      if (result.kind === "not_found") {
        setSearchError(null);
        setManualCreateQuery(queryText);
      }
    },
    [clearSearchFeedback, searchNewContact, searchQuery, t],
  );

  React.useEffect(() => {
    if (step !== "search") return;
    if (!searchQuery) {
      setSearchResults(null);
      setManualCreateQuery(null);
      return;
    }

    if (searchResults?.query === searchQuery) return;
    if (lastSearchedQueryRef.current === searchQuery) return;

    const timer = setTimeout(() => {
      // Enter looked it up meanwhile.
      if (lastSearchedQueryRef.current === searchQuery) return;
      void runSearch(searchQuery, { silentEmpty: true });
    }, SEARCH_DELAY_MS);

    return () => clearTimeout(timer);
  }, [runSearch, searchQuery, searchResults?.query, step]);

  /** A typed change waits for the next pause before it is looked up. */
  const queryTyped = React.useCallback(() => {
    lastSearchedQueryRef.current = "";
    clearSearchFeedback();
  }, [clearSearchFeedback]);

  /** A pasted query is looked up at once; the caller puts it in the field. */
  const searchPasted = React.useCallback(
    (queryText: string) => {
      searchQueryRef.current = queryText;
      void runSearch(queryText);
    },
    [runSearch],
  );

  // A lightning address can be saved before any lookup settles; other queries only once nothing was found.
  const queryIsLightningAddress = isLightningAddress(searchQuery);
  const canCreateContactFromSearch =
    Boolean(searchQuery) &&
    (queryIsLightningAddress ||
      (!searchResults && manualCreateQuery === searchQuery && !searchIsBusy));
  // Stays visible under partial results until every lookup has settled.
  const showSearchLoader =
    Boolean(searchQuery) &&
    (searchIsBusy ||
      (!searchResults && !searchError && manualCreateQuery !== searchQuery));

  return {
    canCreateContactFromSearch,
    clearSearchFeedback,
    queryIsLightningAddress,
    queryTyped,
    runSearch,
    searchError,
    searchPasted,
    searchQuery,
    searchResults,
    showSearchLoader,
  };
};
