import { act, Profiler, useSyncExternalStore, type ReactElement } from "react";
import { Dimensions } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { Button, FloatingActionButton } from "./controls";
import type { TourTarget } from "./guided-tour";
import { ListRow } from "./lists";
import { NavigationRail, TabBar } from "./navigation";
import { useTourTarget, useTourTargetRect } from "./tour-hooks";
import { TourTargets, TourTargetScope } from "./tour-targets";

const seen: Array<TourTarget | null> = [];

function Probe({ name }: { readonly name: string | null }) {
  seen.push(useTourTargetRect(name));
  return null;
}

let shown = { target: true, active: true };
const listeners = new Set<() => void>();
const show = (next: typeof shown) => {
  shown = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

function Target() {
  return <Button ref={useTourTarget("wallet-topup")}>Top up</Button>;
}

function Screen({
  name,
  children = <Target />,
}: {
  readonly name: string | null;
  readonly children?: ReactElement;
}) {
  const { target, active } = useSyncExternalStore(subscribe, () => shown);
  return (
    <TourTargets>
      <TourTargetScope active={active}>
        {target ? children : null}
      </TourTargetScope>
      <Probe name={name} />
    </TourTargets>
  );
}

const flush = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 200)));

beforeEach(() => {
  seen.length = 0;
  shown = { target: true, active: true };
  vi.spyOn(Dimensions, "get").mockReturnValue({
    width: 390,
    height: 844,
    scale: 1,
    fontScale: 1,
  });
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 40, y: 300, width: 120, height: 44 }),
  );
});

afterEach(() => vi.restoreAllMocks());

describe("useTourTargetRect", () => {
  it("highlights the registered element and scrolls it into view", async () => {
    await render(<Screen name="wallet-topup" />);
    await flush();
    expect(seen.at(-1)).toEqual({ top: 292, left: 32, width: 136, height: 60 });
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("finds nothing under another name", async () => {
    await render(<Screen name="open-wallet" />);
    await flush();
    expect(seen.at(-1)).toBeNull();
  });

  it("drops the highlight once the element is gone or its screen is behind another", async () => {
    await render(<Screen name="wallet-topup" />);
    await flush();
    expect(seen.at(-1)).not.toBeNull();

    await act(async () => show({ target: true, active: false }));
    await flush();
    expect(seen.at(-1)).toBeNull();

    await act(async () => show({ target: true, active: true }));
    await flush();
    expect(seen.at(-1)).not.toBeNull();

    await act(async () => show({ target: false, active: true }));
    await flush();
    expect(seen.at(-1)).toBeNull();
  });

  it("follows the element as it moves", async () => {
    await render(<Screen name="wallet-topup" />);
    await flush();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 40, y: 100, width: 120, height: 44 }),
    );
    await flush();
    expect(seen.at(-1)?.top).toBe(92);
  });
});

describe("components that take a tour target", () => {
  const targetable = (tourTarget: string | undefined) => ({
    "a list row": <ListRow title="Wallet" tourTarget={tourTarget} />,
    "a list row with an action": (
      <ListRow
        title="Wallet"
        action={<Button>Open</Button>}
        tourTarget={tourTarget}
      />
    ),
    "a floating button": (
      <FloatingActionButton
        icon="Plus"
        label="Add"
        onPress={() => {}}
        tourTarget={tourTarget}
      />
    ),
    "a tab": (
      <TabBar
        accessibilityLabel="Sections"
        items={[
          { value: "wallet", label: "Wallet", icon: "Wallet", tourTarget },
        ]}
        value="wallet"
        onValueChange={() => {}}
      />
    ),
    "a rail item": (
      <NavigationRail
        accessibilityLabel="Sections"
        items={[
          { value: "wallet", label: "Wallet", icon: "Wallet", tourTarget },
        ]}
        value="wallet"
        onValueChange={() => {}}
      />
    ),
  });

  const rendersOf = async (element: ReactElement) => {
    let renders = 0;
    await render(
      <Profiler id="target" onRender={() => (renders += 1)}>
        {element}
      </Profiler>,
    );
    await flush();
    return renders;
  };

  it.each(Object.entries(targetable(undefined)))(
    "renders %s once without a tour target",
    async (_, element) => {
      expect(await rendersOf(<TourTargets>{element}</TourTargets>)).toBe(1);
    },
  );

  it.each(Object.entries(targetable("wallet")))(
    "renders %s once outside a tour, and registers it inside one",
    async (_, element) => {
      expect(await rendersOf(element)).toBe(1);
      await render(<Screen name="wallet">{element}</Screen>);
      await flush();
      expect(seen.at(-1)).not.toBeNull();
    },
  );
});
