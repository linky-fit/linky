import { derivePubkey, encodeNpub, NostrSecretKey } from "@linky-fit/linkstr";
import { createId } from "@linky-fit/linksync";
import {
  useContactEditor,
  useContactEditorWatchers,
} from "@linky-fit/linky-core/react/contacts/useContactEditor";
import { contactNewPrefillAtom } from "@linky-fit/linky-core/state/contacts/contactForm";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { buttonNamed, byTestId, press, typeInto } from "../../test/dom";
import { render } from "../../test/render";
import { ContactFields } from "./ContactFields";

vi.mock("@linky-fit/linky-core/react/contacts/useContactSuggestions", () => ({
  useContactSuggestions: () => {},
}));

type Params = Parameters<typeof useContactEditor>[0];
type Contact = NonNullable<Params["selectedContact"]>;

const pubkeyOf = (seed: number) =>
  derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(seed)));
const npubOf = (seed: number) => encodeNpub(pubkeyOf(seed));
const npub = npubOf(9);
const brokenNpub = npub.slice(0, -1);

function ContactForm({ params }: { readonly params: Params }) {
  useContactEditorWatchers(params);
  const editor = useContactEditor(params);
  return (
    <>
      <ContactFields
        form={editor.form}
        groupNames={["Work"]}
        includeNpub={params.screen === "contactEdit"}
        setForm={editor.setForm}
      />
      {editor.contactEditsSavable || params.screen === "contactNew" ? (
        <button onClick={() => void editor.handleSaveContact()}>Save</button>
      ) : null}
    </>
  );
}

const openForm = async (
  contact: Omit<Contact, "id"> | null,
  prefilledNpub?: string,
) => {
  const selectedContact = contact && { ...contact, id: createId<"Contact">() };
  const insert = vi.fn<Params["contactsRepository"]["insert"]>(
    () => Effect.void,
  );
  const update = vi.fn<Params["contactsRepository"]["update"]>(
    () => Effect.void,
  );
  const setStatus = vi.fn();
  const params: Params = {
    contacts: selectedContact ? [selectedContact] : [],
    contactsRepository: { insert, update },
    currentNpub: null,
    navigate: vi.fn(),
    restoreContact: vi.fn(async () => ({ ok: true as const })),
    screen: selectedContact ? "contactEdit" : "contactNew",
    selectedContactMetadata: null,
    selectedContact,
    setStatus,
    t: (key) => key,
  };
  const registry = makeTestAppRegistry();
  if (prefilledNpub !== undefined)
    registry.set(contactNewPrefillAtom, {
      lnAddress: "alice@example.com",
      npub: prefilledNpub,
      suggestedName: null,
    });
  const view = await render(<ContactForm params={params} />, registry);
  const field = (name: string) =>
    byTestId<HTMLInputElement>(view, `contact-${name}`);
  return {
    field,
    insert,
    setStatus,
    update,
    pressButton: (name: string) => press(buttonNamed(view, name)),
    saveButton: () => buttonNamed(view, "Save"),
    type: (name: string, value: string) => typeInto(field(name), value),
  };
};

afterEach(() => vi.restoreAllMocks());

it("keeps the saved npub when the typed one is broken", async () => {
  const form = await openForm({ name: "Alice", npub });

  await form.type("npub", brokenNpub);
  await form.pressButton("Save");

  expect(form.setStatus).toHaveBeenCalledExactlyOnceWith(
    "contactIdentifierInvalid",
  );
  expect(form.update).not.toHaveBeenCalled();
  expect(form.field("npub")?.value).toBe(brokenNpub);

  await form.type("npub", npubOf(10));
  await form.pressButton("Save");

  expect(form.update).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    expect.objectContaining({ npub: npubOf(10) }),
  );
});

it("saves the npub a typed name resolves to", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify({ names: { alice: pubkeyOf(10) } })),
  );
  const form = await openForm({ name: "Alice", npub });

  await form.type("npub", "alice@example.com");
  await form.pressButton("Save");

  await vi.waitFor(() =>
    expect(form.update).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({ npub: npubOf(10) }),
    ),
  );
});

it.each([brokenNpub, "alice"])(
  "saves other fields of a contact whose stored npub is %s",
  async (storedNpub) => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 404 }));
    const form = await openForm({ name: "Alice", npub: storedNpub });

    await form.type("name", "Alice B");
    await form.pressButton("Save");

    expect(form.update).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      name: "Alice B",
      nameSetByUser: true,
    });
    expect(fetch).not.toHaveBeenCalled();
  },
);

it("offers to save a group still being typed and saves it", async () => {
  const form = await openForm({ name: "Alice", groupName: "Work" });
  expect(form.saveButton()).toBeNull();

  await form.type("group", " work ");
  expect(form.saveButton()).toBeNull();

  await form.type("group", "Family");
  await form.pressButton("Save");

  expect(form.update).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
    groupNamesJson: '["Work","Family"]',
  });
});

it("keeps a group still being typed when another group is tapped", async () => {
  const form = await openForm({ name: "Alice" });

  await form.type("group", "Family");
  await form.pressButton("Work");
  await form.pressButton("Save");

  expect(form.update).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    expect.objectContaining({ groupNamesJson: '["Work","Family"]' }),
  );
});

it("adds a new contact with the group still being typed", async () => {
  const form = await openForm(null);

  await form.type("name", "Alice");
  await form.type("group", "Family");
  await form.pressButton("Save");

  expect(form.insert).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ name: "Alice", groupName: "Family" }),
  );
});

it("leaves out a typed group whose chip is tapped on and off", async () => {
  const form = await openForm({ name: "Alice" });

  await form.type("group", "work");
  await form.pressButton("Work");
  expect(form.field("group")?.value).toBe("");
  await form.pressButton("Work");

  expect(form.saveButton()).toBeNull();
});

it.each([
  { prefill: npub, stored: npub },
  { prefill: "alice", stored: npubOf(10) },
  { prefill: brokenNpub, stored: undefined },
])(
  "adds a new contact prefilled with $prefill under $stored",
  async ({ prefill, stored }) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ names: { alice: pubkeyOf(10) } })),
    );
    const form = await openForm(null, prefill);
    expect(form.field("npub")).toBeNull();

    await form.pressButton("Save");

    await vi.waitFor(() => expect(form.insert).toHaveBeenCalledOnce());
    const [contact] = form.insert.mock.calls[0] ?? [];
    expect(contact?.lnAddress).toBe("alice@example.com");
    expect(contact?.npub).toBe(stored);
  },
);

it("adds no empty contact when only an unusable prefilled npub is left", async () => {
  const form = await openForm(null, brokenNpub);

  await form.type("ln-address", "");
  await form.pressButton("Save");

  expect(form.setStatus).toHaveBeenCalledExactlyOnceWith("fillAtLeastOne");
  expect(form.insert).not.toHaveBeenCalled();
});
