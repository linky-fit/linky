import { describe, expect, it, vi } from "vitest";
import type { StagedFile } from "../platform/stagedFile";
import { sendFileOnce, sendStagedFiles } from "./sendOnce";

const staged = (id: string): StagedFile => ({
  id,
  name: `${id}.png`,
  type: "image/png",
  size: 1,
  arrayBuffer: async () => new ArrayBuffer(1),
  previewUri: null,
  blob: null,
  uri: null,
});

/** A send that settles only when the test says so. */
const held = () => {
  const settles: Array<(sent: boolean) => void> = [];
  const send = vi.fn<(file: StagedFile) => Promise<boolean>>(
    () => new Promise<boolean>((resolve) => settles.push(resolve)),
  );
  return { send, settle: (sent: boolean) => settles.shift()?.(sent) };
};

describe("sending staged files", () => {
  it("uploads a file once however often send is tapped while it runs", async () => {
    const { send, settle } = held();
    const file = staged("a");
    const first = sendFileOnce(file, send);
    const second = sendFileOnce(file, send);
    settle(true);

    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(send).toHaveBeenCalledOnce();
  });

  it("sends a conversation's files in order once, even when a second screen asks during the pass", async () => {
    const { send, settle } = held();
    const sent = vi.fn();
    const files = [staged("a"), staged("b")];
    const pass = sendStagedFiles("chat", files, send, sent);
    const again = sendStagedFiles("chat", files, send, sent);
    settle(true);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    settle(true);

    expect(await Promise.all([pass, again])).toEqual([true, true]);
    expect(send.mock.calls.map(([file]) => file.id)).toEqual(["a", "b"]);
    expect(sent.mock.calls.map(([file]) => file.id)).toEqual(["a", "b"]);
  });

  it("keeps a file whose upload failed, and the ones after it, for a retry", async () => {
    const { send, settle } = held();
    const sent = vi.fn();
    const files = [staged("a"), staged("b")];
    const pass = sendStagedFiles("chat", files, send, sent);
    settle(false);
    expect(await pass).toBe(false);
    expect(sent).not.toHaveBeenCalled();

    const retry = sendStagedFiles("chat", files, send, sent);
    settle(true);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    settle(true);
    expect(await retry).toBe(true);
    expect(sent.mock.calls.map(([file]) => file.id)).toEqual(["a", "b"]);
  });
});
