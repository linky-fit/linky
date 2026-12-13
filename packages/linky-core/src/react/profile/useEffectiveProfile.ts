import { useAtomValue } from "@linky-fit/linkstr-react";
import { effectiveProfileAtom } from "../../state/contacts/profiles";

export const useEffectiveProfile = () => useAtomValue(effectiveProfileAtom);
