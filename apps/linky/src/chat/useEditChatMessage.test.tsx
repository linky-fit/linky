import type { EnqueueReceipt } from "@linky-fit/linkstr";
import type { EnqueueOutboxInput } from "@linky-fit/linkstr-react";
import { Exit } from "effect";
import { getPublicKey, nip19 } from "nostr-tools";
import React, { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import type {
  ContactIdentityRowLike,
  UpdateLocalNostrMessage,
} from "@linky-fit/linky-core/types/appTypes";

type EnqueueOutbox = (
  input: EnqueueOutboxInput,
) => Promise<Exit.Exit<EnqueueReceipt, { readonly _tag: string }>>;

const { enqueueOutboxMock } = vi.hoisted(() => ({
  enqueueOutboxMock: vi.fn<EnqueueOutbox>(),
}));

vi.mock("@linky-fit/linkstr-react", () => ({
  useLinkstrCommands: () => ({ enqueueOutbox: enqueueOutboxMock }),
}));

import { useEditChatMessage } from "@linky-fit/linky-core/react/messages/useEditChatMessage";

const MY_PRIVATE_KEY = createSecretKey(3);
const CONTACT_PRIVATE_KEY = createSecretKey(4);
const CONTACT_NPUB = nip19.npubEncode(getPublicKey(CONTACT_PRIVATE_KEY));
const EDITED_FROM = "11".repeat(32);
const CURRENT_NSEC = nip19.nsecEncode(MY_PRIVATE_KEY);

const setup = async () => {
  let editChatMessage: (() => Promise<void>) | null = null;
  const setStatus = vi.fn();
  const setChatSendIsBusy = vi.fn();
  const updateLocalNostrMessage = vi.fn<UpdateLocalNostrMessage>();

  const Harness = () => {
    const edit = useEditChatMessage({
      chatDraft: "updated text",
      chatSendIsBusy: false,
      currentNsec: CURRENT_NSEC,
      editContext: {
        messageId: "local-message",
        originalContent: "original text",
        rumorId: EDITED_FROM,
      },
      route: { kind: "chat" },
      selectedContact: {
        id: "contact-1",
        npub: CONTACT_NPUB,
      } satisfies ContactIdentityRowLike,
      setChatDraft: vi.fn(),
      setChatSendIsBusy,
      setEditContext: vi.fn(),
      setStatus,
      t: (key) => key,
      updateLocalNostrMessage,
    });

    React.useEffect(() => {
      editChatMessage = edit;
    }, [edit]);
    return null;
  };

  const { root } = await renderIntoDocument(<Harness />);

  return {
    getEdit: () => editChatMessage,
    root,
    setChatSendIsBusy,
    setStatus,
    updateLocalNostrMessage,
  };
};

describe("useEditChatMessage", () => {
  afterEach(() => {
    enqueueOutboxMock.mockReset();
    vi.restoreAllMocks();
  });

  it("leaves the edit pending when enqueue fails", async () => {
    enqueueOutboxMock.mockResolvedValue(
      Exit.fail({ _tag: "LinkstrNotConfigured" }),
    );
    const harness = await setup();

    await act(async () => {
      await harness.getEdit()?.();
    });

    expect(harness.updateLocalNostrMessage).toHaveBeenCalledOnce();
    expect(harness.updateLocalNostrMessage).toHaveBeenCalledWith(
      "local-message",
      expect.objectContaining({
        rumorId: EDITED_FROM,
        status: "pending",
      }),
    );
    expect(harness.setStatus).toHaveBeenCalledWith(
      expect.stringContaining("errorPrefix"),
    );
    expect(harness.setChatSendIsBusy).toHaveBeenLastCalledWith(false);

    await act(async () => harness.root.unmount());
  });
});
