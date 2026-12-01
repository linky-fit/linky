import type { ContactSearchCandidate } from "@linky-fit/linky-core/react/contacts/useContactCandidates";
import type { ContactSearchResult } from "@linky-fit/linky-core/react/contacts/useContactEditor";
import type {
  ContactFormState,
  ContactNewStep,
} from "@linky-fit/linky-core/types/appTypes";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { provideScanCommands } from "../../test/scanCommands";
import { contactScanTargetAtom } from "../scan/contactScanTarget";

interface FakeEditor {
  form: ContactFormState;
  step: ContactNewStep;
}

const editor = vi.hoisted(() => ({
  ...((): FakeEditor => ({
    form: { groups: [], lnAddress: "", name: "", npub: "" },
    step: "search",
  }))(),
  setForm: vi.fn(),
  setStep: vi.fn(),
  save: vi.fn(),
  add: vi.fn(),
  searchNewContact: vi.fn(
    (): Promise<ContactSearchResult> => new Promise(() => {}),
  ),
  open: vi.fn(),
  addFromIdentifier: vi.fn<(identifier: string) => Promise<void>>(
    async () => {},
  ),
}));

vi.mock("@linky-fit/linky-core/react/contacts/useContactEditor", () => ({
  useContactEditorParams: () => ({}),
  useContactEditorWatchers: () => {},
  useContactEditor: () => ({
    addNewContactFromIdentifier: editor.addFromIdentifier,
    addNewContactFromSearchResult: editor.add,
    contactNewStep: editor.step,
    contactSuggestions: [],
    form: editor.form,
    handleSaveContact: editor.save,
    isSavingContact: false,
    searchNewContact: editor.searchNewContact,
    setContactNewStep: editor.setStep,
    setForm: editor.setForm,
  }),
}));
vi.mock("@linky-fit/linky-core/react/contacts/useContactActions", () => ({
  useOpenContactCandidate: () => editor.open,
}));

import { ContactNewScreen } from "./ContactNewScreen";

const buttonsOf = (container: HTMLElement) => [
  ...container.querySelectorAll<HTMLElement>('button, [role="button"]'),
];

const candidate = (
  fields: Partial<ContactSearchCandidate>,
): ContactSearchCandidate => ({
  isExactMatch: false,
  lnAddress: "",
  name: "",
  nip05: "",
  nip05Verified: false,
  npub: "npub1someone",
  pictureUrl: null,
  query: "",
  usesLinky: false,
  ...fields,
});

describe("ContactNewScreen", () => {
  beforeEach(() => {
    editor.form = { groups: [], lnAddress: "", name: "", npub: "" };
    editor.step = "search";
    editor.searchNewContact.mockImplementation(() => new Promise(() => {}));
  });
  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it("offers to save a typed lightning address before the lookup settles", async () => {
    editor.form = { ...editor.form, npub: "alice@example.com" };
    const container = await render(<ContactNewScreen />);
    const save = container.querySelector<HTMLElement>(
      '[data-testid="contact-create-from-query"]',
    );
    expect(save?.textContent).toBe("Save lightning address");
    await act(async () => save?.click());
    expect(editor.setForm).toHaveBeenCalledWith({
      groups: [],
      lnAddress: "alice@example.com",
      name: "",
      npub: "",
    });
    expect(editor.setStep).toHaveBeenCalledWith("details");
  });

  it("scans a contact's code and lends the scanner its add while open", async () => {
    const registry = makeTestAppRegistry();
    const scan = provideScanCommands(registry);
    const container = await render(<ContactNewScreen />, registry);
    await press(byTestId(container, "scan-contact-button"));
    expect(scan.openScan).toHaveBeenCalledOnce();
    expect(registry.get(contactScanTargetAtom)?.add).toBe(
      editor.addFromIdentifier,
    );
  });

  it("moves to the details when a lightning address is prefilled", async () => {
    editor.form = { ...editor.form, lnAddress: "alice@example.com" };
    await render(<ContactNewScreen />);
    expect(editor.setStep).toHaveBeenCalledWith("details");
  });

  it("shows the details form with its save, and back returns to the search", async () => {
    editor.form = { ...editor.form, lnAddress: "alice@example.com" };
    editor.step = "details";
    const container = await render(<ContactNewScreen />);
    const inputs = container.querySelectorAll("input");
    expect(inputs).toHaveLength(3);
    expect(inputs[1]?.value).toBe("alice@example.com");
    await act(async () =>
      container
        .querySelector<HTMLElement>('[data-testid="contact-save"]')
        ?.click(),
    );
    expect(editor.save).toHaveBeenCalledOnce();
    await act(async () =>
      container
        .querySelector<HTMLElement>('[data-testid="topbar-back"]')
        ?.click(),
    );
    expect(editor.setStep).toHaveBeenLastCalledWith("search");
  });

  it("looks a typed query up once typing pauses, listing every candidate", async () => {
    vi.useFakeTimers();
    editor.form = { ...editor.form, npub: "alice" };
    editor.searchNewContact.mockImplementation(async () => ({
      kind: "found",
      contacts: [
        candidate({ name: "Alice", npub: "npub1alice", usesLinky: true }),
        candidate({ name: "Alice Cooper", npub: "npub1cooper" }),
      ],
    }));
    const container = await render(<ContactNewScreen />);
    expect(editor.searchNewContact).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(editor.searchNewContact).toHaveBeenCalledOnce();
    const rows = container.querySelectorAll(
      '[data-testid="contact-new-search-result"]',
    );
    expect(rows).toHaveLength(2);
    expect(rows[1]?.textContent).toContain("Alice Cooper");
  });

  it("says when the domain of a NIP-05 could not be asked", async () => {
    vi.useFakeTimers();
    editor.form = { ...editor.form, npub: "bob@down.example" };
    editor.searchNewContact.mockImplementation(async () => ({
      kind: "error",
      identifier: "bob@down.example",
    }));
    const container = await render(<ContactNewScreen />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(container.textContent).toContain("bob@down.example");
    expect(
      buttonsOf(container).some(
        (button) => button.textContent === "Save lightning address",
      ),
    ).toBe(true);
  });
});
