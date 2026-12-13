import { parseProfileGeneralStatus } from "@linky-fit/proxy-payment";
export {
  buildProfileGeneralStatus,
  parseProfileGeneralStatus,
  PROFILE_STATUS_CURRENCIES,
  type ProfileStatusCurrency,
} from "@linky-fit/proxy-payment";
const PREFIX = "status:";
export const formatDisplayGeneralStatus = ({
  status,
  currencies,
  providesLabel,
}: {
  status: string | null | undefined;
  currencies: ReadonlyArray<string>;
  providesLabel: string;
}): string | null => {
  const { text } = parseProfileGeneralStatus(status);
  const prov = currencies.length
    ? `${providesLabel} ${currencies.join(", ")}`
    : "";
  return text && prov ? `${text} - ${prov}` : text || prov || null;
};
export const buildStatusFilterValue = (currency: string): string =>
  `${PREFIX}${currency.trim().toUpperCase()}`;
export const isStatusFilterValue = (
  value: string | null | undefined,
): boolean => (value ?? "").startsWith(PREFIX);
export const parseStatusFilterValue = (
  value: string | null | undefined,
): string | null =>
  isStatusFilterValue(value)
    ? (value ?? "").slice(PREFIX.length).trim() || null
    : null;
