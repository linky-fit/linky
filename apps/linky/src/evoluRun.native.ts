import { createEvoluDeps, createRun } from "@evolu/react-native";
import type { EvoluRun } from "@linky-fit/linksync/evolu";

export const createEvoluRun = (): EvoluRun => createRun(createEvoluDeps());
