import type { StringStorage } from "@linky-fit/linkstr";
import { deviceKv } from "./deviceStorage.native";

/** Where the linkstr runtime keeps its outbox and inbox cursor: the device's key-value store, the platform port's `kv`. */
export const linkstrStorage: StringStorage = deviceKv;
