import { useAtomValue } from "@linky-fit/linkstr-react";
import { linkshuCommandsAtom } from "@linky-fit/linky-core/state/linkshu";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
export const useLinkshuCommands = () =>
  Option.getOrNull(AsyncResult.value(useAtomValue(linkshuCommandsAtom)));
