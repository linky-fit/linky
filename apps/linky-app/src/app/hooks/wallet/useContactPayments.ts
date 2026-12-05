import {
  useContactPayments as useCoreContactPayments,
  type UseContactPaymentsParams,
} from "@linky-fit/linky-core/react/wallet/useContactPayments";
import type { ContactId } from "../../../evolu";
import { navigateTo, type useRouting } from "../../../hooks/useRouting";

const openChat = (id: ContactId) => navigateTo({ id, route: "chat" });
const openLnAddressPay = (lnAddress: string) =>
  navigateTo({ route: "lnAddressPay", lnAddress });

/** `useContactPayments` over the hash routes. */
export const useContactPayments = ({
  route,
  ...params
}: Omit<
  UseContactPaymentsParams,
  "openChat" | "openLnAddressPay" | "routeKind"
> & { route: ReturnType<typeof useRouting> }) =>
  useCoreContactPayments({
    ...params,
    openChat,
    openLnAddressPay,
    routeKind: route.kind,
  });
