// Read by name because the package compiles without the DOM types; neither global exists on native.
const browserGlobalField = (global: string, field: string): unknown => {
  const value: unknown = Reflect.get(globalThis, global);
  return typeof value === "object" && value !== null
    ? Reflect.get(value, field)
    : undefined;
};

/** The browser reports no network; false where there is no browser. */
export const browserReportsOffline = (): boolean =>
  browserGlobalField("navigator", "onLine") === false;

/** The page is visible; throws where there is no document, as reading `document` does. */
export const documentIsVisible = (): boolean => {
  if (Reflect.get(globalThis, "document") === undefined)
    throw new ReferenceError("document is not defined");
  return browserGlobalField("document", "visibilityState") === "visible";
};
