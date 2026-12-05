import {
  useMeltRecovery as useCoreMeltRecovery,
  type UseMeltRecoveryParams,
} from "@linky-fit/linky-core/react/wallet/useMeltRecovery";
import { useDocumentVisible } from "../../../hooks/useDocumentVisible";
import { useOnline } from "@linky-fit/linky/platform/useOnline.web";
import { subscribeOnline } from "../../../hooks/subscribeOnline";

/** `useMeltRecovery` on the browser's online state, page visibility and `online` event. */
export const useMeltRecovery = (
  params: Omit<
    UseMeltRecoveryParams,
    "online" | "subscribeReconnect" | "visible"
  >,
): void =>
  useCoreMeltRecovery({
    ...params,
    online: useOnline(),
    subscribeReconnect: subscribeOnline,
    visible: useDocumentVisible(),
  });
