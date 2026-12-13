import { messagesCommandsAtom } from "../../state/messages/commands";
import { useAsyncAtom } from "../helpers";

export const useMessagesCommands = () => useAsyncAtom(messagesCommandsAtom);
