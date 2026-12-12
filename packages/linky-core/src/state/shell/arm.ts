import { keep, keepRead } from "../platform";
export const armAtoms = <A>(durationMs: number) => {
  const valueAtom = keep<A | null>(null);
  const commandsAtom = keepRead((get) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clear = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    get.addFinalizer(clear);
    return {
      arm: (value: A) => {
        clear();
        get.registry.set(valueAtom, value);
        timer = setTimeout(() => {
          timer = null;
          get.registry.set(valueAtom, null);
        }, durationMs);
      },
      disarm: () => {
        clear();
        get.registry.set(valueAtom, null);
      },
    };
  });
  return { commandsAtom, valueAtom };
};
