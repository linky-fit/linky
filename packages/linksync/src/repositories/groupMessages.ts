import type { LinkyDbSchema } from "../model/schema";
import type { LinkyStore } from "../model/store";
import {
  domainTableRepository,
  type DomainRow,
  type DomainTableRepository,
  type DomainWriteRow,
} from "./domainRepository";

type Columns = LinkyDbSchema["groupMessage"];
export type GroupMessageRow = DomainRow<Columns>;
export type GroupMessageInsert = DomainWriteRow<Columns>;
export type GroupMessagesRepository = DomainTableRepository<Columns>;

export const makeGroupMessagesRepository = (
  store: LinkyStore,
): GroupMessagesRepository =>
  domainTableRepository(store, "messages", "groupMessage");
