import { createContext, use } from "react";
import type { SharedValue } from "react-native-reanimated";

/** A docked composer's laid-out height and how much of it sits sunk below the dock, which only the phone apps provide. */
export const ComposerDockContext = createContext<{
  readonly height: SharedValue<number>;
  readonly sunk: SharedValue<number>;
} | null>(null);

/** Where a docked composer writes the height it hides, which the dock then draws below its bottom edge. */
export const useComposerSunk = () => use(ComposerDockContext)?.sunk;
