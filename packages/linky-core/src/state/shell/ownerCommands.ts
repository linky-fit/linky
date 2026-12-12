import { keep } from "../platform";
export interface OwnerCommands<C> {
  readonly read: () => C;
}
export const ownerCommandsAtom = <C>() => keep<OwnerCommands<C> | null>(null);
