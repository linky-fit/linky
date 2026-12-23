import {
  ClientId,
  EnqueueReceipt,
  OutboxJobId,
  RumorId,
  UnixSeconds,
} from "@linky-fit/linkstr";
import type { EnqueueOutboxInput } from "@linky-fit/linkstr-react";
import type { WriteOutcome } from "@linky-fit/linky-core/lib/storeWrite";
import { useDeleteChatMessage } from "@linky-fit/linky-core/react/messages/useDeleteChatMessage";
import { useEditChatMessage } from "@linky-fit/linky-core/react/messages/useEditChatMessage";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import type {
  LocalNostrMessage,
  UpdateLocalNostrMessage,
} from "@linky-fit/linky-core/types/appTypes";
import { Exit } from "effect";
import { getPublicKey, nip19 } from "nostr-tools";
import { act, useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";

const { enqueueOutbox } = vi.hoisted(() => ({
  enqueueOutbox:
    vi.fn<(input: EnqueueOutboxInput) => Promise<Exit.Exit<EnqueueReceipt>>>(),
}));
vi.mock("@linky-fit/linkstr-react", () => ({
  useLinkstrCommands: () => ({ enqueueOutbox }),
}));

const SENT_AT = UnixSeconds.make(1_730_000_000);
const RUMOR = "44".repeat(32);
const FULL: WriteOutcome = { ok: false, error: "disk full" };
const message: LocalNostrMessage = {
  id: "message-1",
  contactId: "contact-1",
  content: "hello",
  createdAtSec: SENT_AT,
  direction: "out",
  pubkey: getPublicKey(createSecretKey(1)),
  rumorId: RUMOR,
  status: "sent",
  wrapId: "55".repeat(32),
};

const setup = async () => {
  const update = vi.fn<UpdateLocalNostrMessage>(async () => ({ ok: true }));
  const markDeleted = vi.fn<
    (message: LocalNostrMessage) => Promise<WriteOutcome>
  >(async () => ({ ok: true }));
  const setText = vi.fn();
  const endEdit = vi.fn();
  const setStatus = vi.fn();
  const actions: {
    edit: () => Promise<void>;
    remove: (message: LocalNostrMessage) => Promise<void>;
  } = { edit: async () => {}, remove: async () => {} };
  const Harness = () => {
    const shared = {
      currentNsec: nip19.nsecEncode(createSecretKey(1)),
      selectedContact: {
        id: "contact-1",
        npub: nip19.npubEncode(getPublicKey(createSecretKey(2))),
      },
      setStatus,
      t: (key: string) => key,
    };
    const edit = useEditChatMessage({
      ...shared,
      chatDraft: "hello there",
      chatSendIsBusy: false,
      editContext: {
        messageId: message.id,
        originalContent: "hello",
        rumorId: RUMOR,
      },
      route: { kind: "chat" },
      setChatDraft: setText,
      setChatSendIsBusy: () => {},
      setEditContext: endEdit,
      updateLocalNostrMessage: update,
    });
    const remove = useDeleteChatMessage({
      ...shared,
      markLocalNostrMessageDeleted: markDeleted,
    });
    useEffect(() => {
      Object.assign(actions, { edit, remove });
    }, [edit, remove]);
    return null;
  };
  await renderIntoDocument(<Harness />);
  return {
    edit: () => act(() => actions.edit()),
    endEdit,
    markDeleted,
    remove: (target = message) => act(() => actions.remove(target)),
    setStatus,
    setText,
    update,
  };
};

beforeEach(() => {
  enqueueOutbox.mockReset().mockImplementation(async ({ ref }) =>
    Exit.succeed(
      new EnqueueReceipt({
        jobId: OutboxJobId.make("job-1"),
        ref,
        rumorId: RumorId.make("33".repeat(32)),
        clientId: ClientId.make("client-1"),
        sentAt: SENT_AT,
      }),
    ),
  );
});

describe("editing a message", () => {
  it("queues the edit, shows it and ends the editing", async () => {
    const { edit, endEdit, setStatus, setText, update } = await setup();
    await edit();

    expect(update).toHaveBeenCalledExactlyOnceWith(
      message.id,
      expect.objectContaining({
        content: "hello there",
        editedAtSec: SENT_AT,
        status: "pending",
      }),
    );
    expect(setText).toHaveBeenCalledWith("");
    expect(endEdit).toHaveBeenCalledWith(null);
    expect(setStatus).not.toHaveBeenCalled();
  });

  it("keeps the message and the edited text when the outbox cannot store the edit", async () => {
    const { edit, endEdit, setStatus, setText, update } = await setup();
    enqueueOutbox.mockResolvedValueOnce(Exit.die(new Error("Quota exceeded")));
    await edit();

    expect(update).not.toHaveBeenCalled();
    expect(setText).not.toHaveBeenCalled();
    expect(endEdit).not.toHaveBeenCalled();
    expect(setStatus.mock.calls).toEqual([["chatEditFailed"]]);
  });

  it("says the edit is still sent when only this device could not save it", async () => {
    const { edit, endEdit, setStatus, update } = await setup();
    update.mockResolvedValueOnce(FULL);
    await edit();

    expect(endEdit).toHaveBeenCalledWith(null);
    expect(setStatus.mock.calls).toEqual([["chatEditNotSaved"]]);
  });
});

describe("deleting a message", () => {
  it("queues the deletion request, then marks the message", async () => {
    const { markDeleted, remove, setStatus } = await setup();
    await remove();

    expect(enqueueOutbox.mock.calls[0]?.[0].op._tag).toBe("chat.delete");
    expect(markDeleted).toHaveBeenCalledExactlyOnceWith(message);
    expect(setStatus).not.toHaveBeenCalled();
  });

  it("keeps the message when the outbox cannot store the request, so it can be deleted again", async () => {
    const { markDeleted, remove, setStatus } = await setup();
    enqueueOutbox.mockResolvedValueOnce(Exit.die(new Error("Quota exceeded")));
    await remove();

    expect(markDeleted).not.toHaveBeenCalled();
    expect(setStatus.mock.calls).toEqual([["chatDeleteFailed"]]);
  });

  it("says when only this device could not delete it", async () => {
    const { markDeleted, remove, setStatus } = await setup();
    markDeleted.mockResolvedValueOnce(FULL);
    await remove();

    expect(setStatus.mock.calls).toEqual([["chatDeleteNotSaved"]]);
  });

  it("deletes a message that was never sent only here, and says when that fails", async () => {
    const { markDeleted, remove, setStatus } = await setup();
    markDeleted.mockResolvedValueOnce(FULL);
    await remove({ ...message, rumorId: null });

    expect(enqueueOutbox).not.toHaveBeenCalled();
    expect(setStatus.mock.calls).toEqual([["chatDeleteFailed"]]);
  });
});
