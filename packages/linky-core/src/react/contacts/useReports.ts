import { encodeNpub } from "@linky-fit/linkstr";
import { formatShortNpub } from "../../utils/formatting";
import { useNpubMessageContactInfo } from "./useDisplayContacts";
import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useCallback } from "react";
import {
  reportKey,
  shouldWarn,
  type ReportTarget,
} from "../../lib/contactReports";
import {
  contactReportsAtom,
  dismissalsAtom,
  logModeration,
} from "../../state/contacts/reports";

export const useWarningReporters = (target: ReportTarget | null) => {
  const key = target ? reportKey(target) : "";
  const reporters = useAtomValue(contactReportsAtom, (reports) =>
    reports.get(key),
  );
  const seen = useAtomValue(dismissalsAtom, (dismissals) => dismissals[key]);
  return shouldWarn(reporters, seen) ? reporters : undefined;
};

export function useReporterNames(target: ReportTarget | null) {
  const reporters = useWarningReporters(target);
  const info = useNpubMessageContactInfo();
  if (!reporters) return null;
  return [...reporters.keys()].map((pubkey) => {
    const npub = encodeNpub(pubkey);
    return info(npub)?.displayName || formatShortNpub(npub);
  });
}

export const useDismissReport = () => {
  const reports = useAtomValue(contactReportsAtom);
  const set = useAtomSet(dismissalsAtom);
  return useCallback(
    (target: ReportTarget, restoring = false) => {
      const key = reportKey(target);
      const reporters = reports.get(key);
      if (!reporters || (restoring && reporters.size < 3)) return;
      set((old) => ({ ...old, [key]: Object.fromEntries(reporters) }));
      logModeration("dismiss", target);
    },
    [reports, set],
  );
};
