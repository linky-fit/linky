import { Atom } from "effect/reactivity";
import { readBlockList, subscribeBlockList } from "../../lib/blockList";
import { platformAtom } from "../platform";

/** The block list, current after every local block, unblock or mute list merge. */
export const blockListAtom = Atom.keepAlive(
  Atom.make((get) => {
    const { kv } = get(platformAtom);
    get.addFinalizer(
      subscribeBlockList(kv, () => get.setSelf(readBlockList(kv))),
    );
    return readBlockList(kv);
  }),
);
