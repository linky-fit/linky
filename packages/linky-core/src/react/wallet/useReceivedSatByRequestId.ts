import { useAtomValue } from "@linky-fit/linkstr-react";
import { receivedSatByRequestIdAtom } from "../../state/wallet/history";

export const useReceivedSatByRequestId = () =>
  useAtomValue(receivedSatByRequestIdAtom);
