import { Atom } from "effect/reactivity";
import { readBlockList, subscribeBlockList } from "../../lib/blockList";
import { platformAtom } from "../platform";
export const blockListAtom = Atom.keepAlive(
  Atom.make((get) => {
    const { kv } = get(platformAtom);
    get.addFinalizer(
      subscribeBlockList(kv, () => get.setSelf(readBlockList(kv))),
    );
    return readBlockList(kv);
  }),
);
