import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { FONT_WAIT_MS, useManrope } from "./fonts.web";

vi.mock("expo-asset", () => ({
  Asset: { fromModule: (uri: string) => ({ uri }) },
}));
vi.mock("@expo-google-fonts/manrope/400Regular", () => ({
  Manrope_400Regular: "/400.ttf",
}));
vi.mock("@expo-google-fonts/manrope/600SemiBold", () => ({
  Manrope_600SemiBold: "/600.ttf",
}));
vi.mock("@expo-google-fonts/manrope/700Bold", () => ({
  Manrope_700Bold: "/700.ttf",
}));

const added: Array<string> = [];
const requests = new Map<
  string,
  { readonly resolve: () => void; readonly reject: (cause: Error) => void }
>();

const request = (weight: string) => {
  const found = requests.get(weight);
  if (found === undefined) throw new Error(`Manrope ${weight} never loaded`);
  return found;
};

const App = () => {
  const [ready] = useManrope();
  return ready ? "open" : "starting";
};

beforeEach(() => {
  vi.useFakeTimers();
  added.length = 0;
  requests.clear();
  vi.stubGlobal(
    "FontFace",
    class {
      readonly weight: string;
      constructor(
        _family: string,
        _source: string,
        { weight }: { readonly weight: string },
      ) {
        this.weight = weight;
      }
      load() {
        return new Promise<void>((resolve, reject) => {
          requests.set(this.weight, { resolve, reject });
        });
      }
    },
  );
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { add: ({ weight }: { weight: string }) => added.push(weight) },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("opens the app once the three weights are in", async () => {
  const container = await render(<App />);
  await act(async () => {
    request("400").resolve();
    request("600").resolve();
  });
  expect(container.textContent).toBe("starting");
  await act(async () => request("700").resolve());
  expect(container.textContent).toBe("open");
  expect(added).toEqual(["400", "600", "700"]);
});

it("opens the app with the weights that loaded when one fails", async () => {
  const container = await render(<App />);
  await act(async () => {
    request("400").resolve();
    request("600").reject(new Error("network"));
    request("700").resolve();
  });
  expect(container.textContent).toBe("open");
  expect(added).toEqual(["400", "700"]);
});

it("stops waiting for a stuck font and leaves it out when it arrives late", async () => {
  const container = await render(<App />);
  await act(async () => request("400").resolve());
  await act(async () => vi.advanceTimersByTimeAsync(FONT_WAIT_MS - 1));
  expect(container.textContent).toBe("starting");
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(container.textContent).toBe("open");
  await act(async () => request("700").resolve());
  expect(added).toEqual(["400"]);
});
