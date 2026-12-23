import type { ContactSearchResult } from "@linky-fit/linky-core/react/contacts/useContactEditor";
import { useContactSearch } from "@linky-fit/linky-core/react/contacts/useContactSearch";
import { act, useEffect, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";

const found = (query: string): ContactSearchResult => ({
  kind: "found",
  contacts: [
    {
      isExactMatch: true,
      lnAddress: "",
      name: `Result for ${query}`,
      nip05: "",
      nip05Verified: false,
      npub: `npub1${query}`,
      pictureUrl: null,
      query,
      usesLinky: true,
    },
  ],
});

/** Lookups in the order they started; each settles when the test answers it. */
let lookups: Array<{ query: string; answer: () => Promise<void> }> = [];
let type: (text: string) => Promise<void>;
let enter: () => Promise<void>;

const searchNewContact = (query = "") =>
  new Promise<ContactSearchResult>((resolve) => {
    lookups.push({
      query,
      answer: () => act(async () => resolve(found(query))),
    });
  });
const t = (key: string) => key;

function Search() {
  const [query, setQuery] = useState("");
  const search = useContactSearch({
    query,
    searchNewContact,
    step: "search",
    t,
  });
  useEffect(() => {
    type = (text) =>
      act(async () => {
        search.queryTyped();
        setQuery(text);
      });
    enter = () => act(async () => void search.runSearch());
  });
  return search.searchResults?.contacts.map(({ name }) => name).join();
}

const pass = (ms: number) =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const queries = () => lookups.map(({ query }) => query);

beforeEach(() => {
  vi.useFakeTimers();
  lookups = [];
});
afterEach(() => {
  vi.useRealTimers();
});

it("looks a name up once, 400 ms after the last keystroke", async () => {
  await render(<Search />);
  for (const text of ["j", "ja", "jan", "jana"]) {
    await type(text);
    await pass(300);
  }
  expect(queries()).toEqual([]);
  await pass(99);
  expect(queries()).toEqual([]);
  await pass(1);
  expect(queries()).toEqual(["jana"]);
});

it("does not repeat a lookup Enter already started", async () => {
  await render(<Search />);
  await type("jana");
  await pass(350);
  await enter();
  await pass(400);
  expect(queries()).toEqual(["jana"]);
});

it("keeps the newer query's result when an older lookup answers last", async () => {
  const container = await render(<Search />);
  await type("jan");
  await pass(400);
  await type("jana");
  await pass(400);
  expect(queries()).toEqual(["jan", "jana"]);

  await lookups[1]?.answer();
  expect(container.textContent).toBe("Result for jana");
  await lookups[0]?.answer();
  expect(container.textContent).toBe("Result for jana");
});

it("shows nothing for a query that changed before its lookup answered", async () => {
  const container = await render(<Search />);
  await type("jan");
  await pass(400);
  expect(queries()).toEqual(["jan"]);
  await type("jana");
  await lookups[0]?.answer();
  expect(container.textContent).toBe("");
});
