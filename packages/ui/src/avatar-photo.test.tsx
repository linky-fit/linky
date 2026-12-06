import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AvatarPhoto } from "./avatar-photo.tsx";
import { clearAvatarPhotoCache } from "./avatar-photo-cache.ts";

const first = "https://avatars.example/first.svg";
const second = "https://avatars.example/second.svg";

/** Each fetch waits until the test answers it, by URL. */
const answers = new Map<string, (response: Response) => void>();
vi.stubGlobal(
  "fetch",
  (uri: string) =>
    new Promise<Response>((resolve) => answers.set(uri, resolve)),
);
const answer = (uri: string, status: number, text = "") =>
  act(async () =>
    answers.get(uri)?.(
      new Response(
        `<svg xmlns="http://www.w3.org/2000/svg"><text>${text}</text></svg>`,
        { status },
      ),
    ),
  );

const roots: Root[] = [];
afterEach(async () => {
  await act(async () => roots.splice(0).forEach((root) => root.unmount()));
  answers.clear();
  clearAvatarPhotoCache();
  document.body.innerHTML = "";
});

/** Renders `AvatarPhoto` with each of `uris` in turn, as a shuffle does. */
const shuffle = async (onError: () => void, ...uris: string[]) => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  roots.push(root);
  for (const uri of uris)
    await act(async () =>
      root.render(<AvatarPhoto uri={uri} onError={onError} />),
    );
  return container;
};

describe("AvatarPhoto on phones", () => {
  it("keeps the current uri's picture when an earlier uri's request answers last", async () => {
    const container = await shuffle(vi.fn(), first, second);
    await answer(second, 200, "second");
    await answer(first, 200, "first");
    expect(container.textContent).toBe("second");
  });

  it("ignores an earlier uri's request failing after the uri changed", async () => {
    const onError = vi.fn();
    await shuffle(onError, first, second);
    await answer(first, 500);
    expect(onError).not.toHaveBeenCalled();
    await answer(second, 500);
    expect(onError).toHaveBeenCalledOnce();
  });
});
