import {
  derivePubkey,
  encodeNpub,
  NostrSecretKey,
  type ProfileMetadata,
} from "@linky-fit/linkstr";
import { createId, ShardDbError } from "@linky-fit/linksync";
import {
  useContactEditor,
  useContactEditorWatchers,
} from "@linky-fit/linky-core/react/contacts/useContactEditor";
import { parseDefaultLightningAddressNpub } from "@linky-fit/linky-core/lib/derivedProfile";
import {
  contactNewPrefillAtom,
  type ContactNewPrefill,
} from "@linky-fit/linky-core/state/contacts/contactForm";
import { saveCachedProfile } from "@linky-fit/linky-core/lib/profileCache";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { Button, Form, SubmitButton } from "@linky-fit/ui";
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import {
  buttonNamed,
  byTestId,
  press,
  pressEnter,
  typeInto,
} from "../../test/dom";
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
    <Form onSubmit={() => void editor.handleSaveContact()}>
      <ContactFields
        form={editor.form}
        groupNames={["Work"]}
        includeNpub={params.screen === "contactEdit"}
        setForm={editor.setForm}
      />
      <Button onPress={() => editor.resetEditedContactFieldFromNostr("name")}>
        restore name
      </Button>
      <Button
        onPress={() => editor.resetEditedContactFieldFromNostr("lnAddress")}
      >
        restore ln-address
      </Button>
      {editor.contactEditsSavable || params.screen === "contactNew" ? (
        <SubmitButton>Save</SubmitButton>
      ) : null}
    </Form>
  );
}

const openForm = async (
  contact: Omit<Contact, "id"> | null,
  prefill: ContactNewPrefill | null = null,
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
  registry.set(contactNewPrefillAtom, prefill);
  const view = await render(<ContactForm params={params} />, registry);
  const field = (name: string) =>
    byTestId<HTMLInputElement>(view, `contact-${name}`);
  return {
    cacheProfile: (profileNpub: string, metadata: ProfileMetadata) =>
      saveCachedProfile(
        registry.get(platformAtom).kv,
        profileNpub,
        metadata,
        1,
      ),
    field,
    insert,
    setStatus,
    update,
    pressEnter: (name: string) => pressEnter(field(name)),
    pressButton: (name: string) => press(buttonNamed(view, name)),
    button: (name: string) => buttonNamed(view, name),
    saveButton: () => buttonNamed(view, "Save"),
    /** Another device changes the open contact; the next render shows it. */
    syncContact: (changes: Partial<Contact>) => {
      if (selectedContact)
        params.selectedContact = { ...selectedContact, ...changes };
    },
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

it("keeps the groups below the field, where adding one does not move it", async () => {
  const form = await openForm({ name: "Alice" });
  const position = form
    .field("group")
    ?.compareDocumentPosition(form.button("Work") ?? document);
  expect(position).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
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

it("saves on Enter only when there is something to save", async () => {
  const form = await openForm({ name: "Alice" });

  await form.pressEnter("name");
  expect(form.update).not.toHaveBeenCalled();

  await form.type("name", "Alice B");
  await form.pressEnter("name");
  expect(form.update).toHaveBeenCalledOnce();
});

it("confirms the typed group on Enter without saving the contact", async () => {
  const form = await openForm({ name: "Alice" });

  await form.type("group", "Family");
  await form.pressEnter("group");
  expect(form.field("group")?.value).toBe("");
  await form.pressEnter("group");
  expect(form.update).not.toHaveBeenCalled();

  await form.pressEnter("name");
  expect(form.update).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    expect.objectContaining({ groupNamesJson: '["Family"]' }),
  );
});

const groupOf = (length: number, letter: string) => letter.repeat(length);

it.each([null, { name: "Alice", groupName: "Work" }])(
  "refuses groups that together do not fit, keeping what was typed (%o)",
  async (contact) => {
    const form = await openForm(contact);
    const [first, second] = [groupOf(600, "a"), groupOf(600, "b")];

    await form.type("name", "Alice B");
    await form.type("group", `${first},`);
    await form.type("group", second);
    await form.pressButton("Save");

    expect(form.setStatus).toHaveBeenCalledExactlyOnceWith(
      "contactGroupsTooLong",
    );
    expect(form.insert).not.toHaveBeenCalled();
    expect(form.update).not.toHaveBeenCalled();
    expect(form.field("name")?.value).toBe("Alice B");

    await form.pressButton(first);
    await form.pressButton("Save");

    const saved = contact ? form.update : form.insert;
    expect(JSON.stringify(saved.mock.calls)).toContain(second);
  },
);

it.each(["name", "npub", "ln-address"])(
  "refuses a %s that does not fit instead of clearing it",
  async (name) => {
    const form = await openForm({ name: "Alice", npub });
    const tooLong = "a".repeat(1001);

    await form.type(name, tooLong);
    await form.pressButton("Save");

    expect(form.setStatus).toHaveBeenCalledExactlyOnceWith(
      "contactFieldTooLong",
    );
    expect(form.update).not.toHaveBeenCalled();
    expect(form.field(name)?.value).toBe(tooLong);
  },
);

const paidAddress = (lnAddress: string): ContactNewPrefill => ({
  lnAddress,
  npub: parseDefaultLightningAddressNpub(lnAddress),
  suggestedName: null,
});

it.each([
  ["is not registered", async () => new Response(null, { status: 404 })],
  [
    "cannot be looked up",
    async () => {
      throw new TypeError("Failed to fetch");
    },
  ],
])("saves a paid linky.fit address whose name %s", async (_case, respond) => {
  vi.spyOn(globalThis, "fetch").mockImplementation(respond);
  const form = await openForm(null, paidAddress("bob@linky.fit"));

  await form.pressButton("Save");

  await vi.waitFor(() =>
    expect(form.setStatus).toHaveBeenCalledExactlyOnceWith("contactSaved"),
  );
  expect(form.insert).toHaveBeenCalledExactlyOnceWith({
    id: expect.any(String),
    lnAddress: "bob@linky.fit",
    lnAddressSetByUser: true,
  });
});

it("links a paid linky.fit address to the npub its name belongs to", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify({ names: { bob: pubkeyOf(10) } })),
  );
  const form = await openForm(null, paidAddress("bob@linky.fit"));

  await form.pressButton("Save");

  await vi.waitFor(() =>
    expect(form.insert).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        lnAddress: "bob@linky.fit",
        npub: npubOf(10),
      }),
    ),
  );
});

it.each([
  ["someone else's linky.fit name", "carol@linky.fit", { npub: npubOf(11) }],
  ["an unregistered linky.fit name", "dave@linky.fit", {}],
  ["another person's npub address", `${npub}@linky.fit`, { npub }],
  ["an address elsewhere", "carol@example.com", {}],
  ["a malformed address", "carol@example.com@linky.fit", {}],
])(
  "never gives %s the npub of the person just paid",
  async (_case, lnAddress, linked) => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify({ names: { bob: pubkeyOf(10), carol: pubkeyOf(11) } }),
        ),
    );
    const form = await openForm(null, paidAddress("bob@linky.fit"));

    await form.type("ln-address", lnAddress);
    await form.pressButton("Save");

    await vi.waitFor(() =>
      expect(form.insert).toHaveBeenCalledExactlyOnceWith({
        id: expect.any(String),
        lnAddress,
        lnAddressSetByUser: true,
        ...linked,
      }),
    );
  },
);

it("links no npub to an address typed by hand", async () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  const form = await openForm(null);

  await form.type("ln-address", "carol@linky.fit");
  await form.pressButton("Save");

  expect(form.insert).toHaveBeenCalledExactlyOnceWith({
    id: expect.any(String),
    lnAddress: "carol@linky.fit",
    lnAddressSetByUser: true,
  });
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps an address and npub the user combined by hand", async () => {
  const form = await openForm({ name: "Alice", npub });

  await form.type("npub", npubOf(10));
  await form.type("ln-address", "carol@linky.fit");
  await form.pressButton("Save");

  expect(form.update).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    expect.objectContaining({
      npub: npubOf(10),
      lnAddress: "carol@linky.fit",
      lnAddressSetByUser: true,
    }),
  );
});

it.each([
  ["name", { name: "Carol", nameSetByUser: null }],
  ["ln-address", { lnAddress: "carol@example.com", lnAddressSetByUser: null }],
])(
  "restores the %s of a newly typed npub only together with it",
  async (name, restored) => {
    const form = await openForm({
      name: "My Bob",
      nameSetByUser: true,
      npub,
      lnAddress: "bob@example.com",
      lnAddressSetByUser: true,
    });
    form.cacheProfile(npubOf(11), {
      name: "Carol",
      lud16: "carol@example.com",
    });

    await form.type("npub", npubOf(11));
    await form.pressButton(`restore ${name}`);

    expect(form.update).not.toHaveBeenCalled();
    expect(form.field(name)?.value).toBe("");

    await form.pressButton("Save");

    expect(form.update).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      npub: npubOf(11),
      ...restored,
    });
  },
);

it("restores a field of the saved npub at once", async () => {
  const form = await openForm({
    name: "Bob",
    npub,
    lnAddress: "old@example.com",
    lnAddressSetByUser: true,
  });
  form.cacheProfile(npub, { lud16: "bob@example.com" });

  await form.pressButton("restore ln-address");

  expect(form.update).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
    lnAddress: "bob@example.com",
    lnAddressSetByUser: null,
  });
  expect(form.saveButton()).toBeNull();
});

it("restores nothing into a contact another device gave a new npub", async () => {
  const form = await openForm({
    name: "Bob",
    npub,
    lnAddress: "old@example.com",
    lnAddressSetByUser: true,
  });
  form.cacheProfile(npub, { lud16: "bob@example.com" });

  form.syncContact({ npub: npubOf(11) });
  await form.type("name", "Bobby");
  await form.pressButton("restore ln-address");

  expect(form.update).not.toHaveBeenCalled();
});

it("saves nothing when an unknown paid address is cleared", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(null, { status: 404 }),
  );
  const form = await openForm(null, paidAddress("bob@linky.fit"));

  await form.type("ln-address", "");
  await form.pressButton("Save");

  await vi.waitFor(() =>
    expect(form.setStatus).toHaveBeenCalledExactlyOnceWith("fillAtLeastOne"),
  );
  expect(form.insert).not.toHaveBeenCalled();
});

it.each([null, { name: "Alice" }])(
  "explains a failed write without its raw error and keeps the form (%o)",
  async (contact) => {
    const form = await openForm(contact);
    const failure = Effect.fail(
      new ShardDbError({ table: "contact", message: "invalid name" }),
    );
    form.insert.mockReturnValue(failure);
    form.update.mockReturnValue(failure);

    await form.type("name", "Alice B");
    await form.pressButton("Save");

    expect(form.setStatus).toHaveBeenCalledExactlyOnceWith("contactSaveFailed");
    expect(form.field("name")?.value).toBe("Alice B");
    expect(form.saveButton()).not.toBeNull();
  },
);
