import { useAtomValue } from "@linky-fit/linkstr-react";
import { linkshuCommandsAtom } from "@linky-fit/linky-core/state/linkshu/commands";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";

/** The linkshu commands, null until the wallet runtime is up. */
export const useLinkshuCommands = () =>
  Option.getOrNull(AsyncResult.value(useAtomValue(linkshuCommandsAtom)));
