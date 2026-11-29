import type { ContactSearchCandidate } from "@linky-fit/linky-core/react/contacts/useContactCandidates";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { ContactSearchCandidateRow } from "./ContactSearchCandidateRow";

const candidate = (
  fields: Partial<ContactSearchCandidate>,
): ContactSearchCandidate => ({
  isExactMatch: true,
  lnAddress: "",
  name: "Alice",
  nip05: "",
  nip05Verified: false,
  npub: "npub1alice",
  pictureUrl: null,
  query: "alice",
  usesLinky: false,
  ...fields,
});

const marksOf = (container: HTMLElement) =>
  [...container.querySelectorAll('[role="img"][aria-label]')]
    .map((mark) => mark.getAttribute("aria-label"))
    .filter((label) => label !== "Alice");

const renderRow = (found: ContactSearchCandidate) => {
  const onAdd = vi.fn();
  const onOpen = vi.fn();
  return render(
    <ContactSearchCandidateRow
      candidate={found}
      isSavingContact={false}
      onAdd={onAdd}
      onOpen={onOpen}
    />,
  ).then((container) => ({ container, onAdd, onOpen }));
};

describe("ContactSearchCandidateRow", () => {
  it("checks a verified address once and marks a Linky profile", async () => {
    const { container } = await renderRow(
      candidate({
        lnAddress: "alice@linky.fit",
        nip05: "alice@linky.fit",
        nip05Verified: true,
        usesLinky: true,
      }),
    );
    expect(marksOf(container)).toEqual(["Verified NIP-05 name", "Uses Linky"]);
    expect(container.textContent?.match(/alice@linky\.fit/g)).toHaveLength(1);
  });

  it("marks a profile of another Nostr client", async () => {
    const { container } = await renderRow(candidate({}));
    expect(marksOf(container)).toEqual(["Nostr profile"]);
  });

  it("opens the candidate from its row and saves it only from its button", async () => {
    const found = candidate({});
    const { container, onAdd, onOpen } = await renderRow(found);
    await act(async () =>
      container.querySelector<HTMLElement>('[aria-label="Alice"]')?.click(),
    );
    expect(onOpen).toHaveBeenCalledWith(found);
    expect(onAdd).not.toHaveBeenCalled();
    await act(async () =>
      container
        .querySelector<HTMLElement>('[data-testid="contact-candidate-save"]')
        ?.click(),
    );
    expect(onAdd).toHaveBeenCalledWith(found);
  });

  it("offers to open, not save, the user's own identity or a saved contact", async () => {
    const { container } = await renderRow(candidate({ isSelf: true }));
    expect(
      container.querySelector('[data-testid="contact-candidate-open"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-testid="contact-candidate-save"]'),
    ).toBeNull();
  });
});
