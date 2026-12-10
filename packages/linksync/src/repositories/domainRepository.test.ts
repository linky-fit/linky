import { describe, expect, it } from "vitest";
import { createId } from "../model/ids";
import { linkyStore, runNow } from "../testing/linky";
import { domainTableRepository } from "./domainRepository";

describe("domainTableRepository", () => {
  it("encodes booleans as SqliteBoolean on disk and decodes them back as booleans", () => {
    const { db, store } = linkyStore();
    const contacts = domainTableRepository(store, "contacts", "contact");
    const id = createId<"Contact">();

    runNow(
      contacts.insert({
        id,
        name: "Alice",
        nameSetByUser: true,
        lnAddressSetByUser: false,
      }),
    );

    const [raw] = runNow(db.readTable("contact"));
    expect(raw?.nameSetByUser).toBe(1);
    expect(raw?.lnAddressSetByUser).toBe(0);
    expect(raw?.archivedAtSec).toBeNull();

    const record = runNow(contacts.byId(id));
    expect(record).toMatchObject({
      id,
      name: "Alice",
      nameSetByUser: true,
      lnAddressSetByUser: false,
      archivedAtSec: null,
    });
    expect(record).not.toHaveProperty("isDeleted");

    runNow(contacts.update(id, { nameSetByUser: null }));
    expect(runNow(contacts.byId(id))?.nameSetByUser).toBeNull();
    expect(runNow(db.readTable("contact"))[0]?.nameSetByUser).toBeNull();
  });
});
