import { useAtomValue } from "@linky-fit/linkstr-react";
import type { ReceivedSatByRequestId } from "../../lib/paymentRequestStatus";
import { receivedSatByRequestIdAtom } from "../../state/wallet/history";

/** What the synced payment history received per request id, on every device of the account. */
export const useReceivedSatByRequestId = (): ReceivedSatByRequestId =>
  useAtomValue(receivedSatByRequestIdAtom);
