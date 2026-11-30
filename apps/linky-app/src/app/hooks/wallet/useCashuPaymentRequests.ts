import type { ContactId } from "@linky-fit/linksync";
import { useCashuPaymentRequests as useCoreCashuPaymentRequests } from "@linky-fit/linky-core/react/wallet/useCashuPaymentRequests";
import { useContactPaymentRequest } from "@linky-fit/linky-core/react/wallet/useContactPaymentRequest";
import type { LoggedPaymentEventParams } from "@linky-fit/linky-core/types/appTypes";
import { navigateTo, type useRouting } from "../../../hooks/useRouting";
import { MAIN_MINT_URL } from "../../../utils/mint";
import type { useContactsMessagingComposition } from "../composition/useContactsMessagingComposition";

type ContactsMessaging = ReturnType<typeof useContactsMessagingComposition>;

const openChat = (id: ContactId) => navigateTo({ route: "chat", id });
const leaveTo = (destination: "chat" | "contact", id: ContactId) =>
  navigateTo({ route: destination, id });

/** NUT-18 payment requests over the hash routes: paying them, and asking the pay screen's contact for one. */
export const useCashuPaymentRequests = ({
  logPaymentEvent,
  payAmount,
  route,
  sendChatMessage,
  ...params
}: Omit<
  Parameters<typeof useCoreCashuPaymentRequests>[0],
  "mainMintUrl" | "openChat"
> & {
  logPaymentEvent: (event: LoggedPaymentEventParams) => void;
  payAmount: string;
  route: ReturnType<typeof useRouting>;
  sendChatMessage: ContactsMessaging["sendChatMessage"];
}) => {
  const requestSelectedContact = useContactPaymentRequest({
    currentNpub: params.currentNpub,
    leaveTo,
    logPaymentEvent,
    mainMintUrl: MAIN_MINT_URL,
    payAmount,
    contactId: route.kind === "contactPay" ? route.id : null,
    selectedContact: params.selectedContact,
    sendChatMessage,
    setStatus: params.setStatus,
    t: params.t,
  });
  return {
    ...useCoreCashuPaymentRequests({
      ...params,
      mainMintUrl: MAIN_MINT_URL,
      openChat,
    }),
    requestSelectedContact,
  };
};
