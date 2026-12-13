import { advertisedProxyPaymentCurrencies as advertised } from "@linky-fit/proxy-payment";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useMemo } from "react";
import { myProfileAtom } from "../../state/contacts/profiles";
import { useSetting } from "../useLinksync";

export const ownProxyPaymentCurrencies = (
  setting: readonly string[] | null,
  status: string | null,
) =>
  advertised(
    setting === null ? null : { proxyPaymentCurrencies: setting },
    status,
  );
export const useOwnProxyPaymentCurrencies = () => {
  const setting = useSetting("proxyPaymentCurrencies");
  const status = useAtomValue(myProfileAtom, (m) => m.status);
  return useMemo(
    () => ownProxyPaymentCurrencies(setting, status),
    [setting, status],
  );
};
