import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "../../../test/render";
import { MintIcon } from "./MintParts";

const shown: {
  uri: string | undefined;
  onError: ((uri: string) => void) | undefined;
}[] = vi.hoisted(() => []);
vi.mock("@linky-fit/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/ui")>()),
  Avatar: ({
    uri,
    onError,
  }: {
    uri?: string;
    onError?: (uri: string) => void;
  }) => {
    shown.push({ uri, onError });
    return null;
  },
}));
vi.mock(
  "@linky-fit/linky-core/state/wallet/mintInfo",
  async (importOriginal) => {
    const { Atom } = await import("effect/reactivity");
    return {
      ...(await importOriginal<
        typeof import("@linky-fit/linky-core/state/wallet/mintInfo")
      >()),
      mintInfoByUrlAtom: Atom.make(new Map()),
    };
  },
);

describe("MintIcon", () => {
  it("tries each icon once and ends on the letter when every one fails, as on Android where the generic SVG cannot load", async () => {
    await render(<MintIcon mint="https://mint.example" />);
    const tried: (string | undefined)[] = [];
    for (let attempt = 0; attempt < 5; attempt++) {
      const last = shown.at(-1);
      tried.push(last?.uri);
      if (last?.uri === undefined) break;
      await act(async () => last.onError?.(last.uri ?? ""));
    }
    expect(tried).toEqual([
      "https://mint.example/favicon.ico",
      expect.stringMatching(/^data:/),
      undefined,
    ]);
  });
});
