/** Where a device keeps whether the live inspector and the 24-hour log run; "true", "false" or absent. */
export const INSPECTOR_ENABLED_STORAGE_KEY = "linky.inspector_enabled";
export const INSPECTOR_LOGS_ENABLED_STORAGE_KEY =
  "linky.inspector_logs_enabled";

/** A stored "true" or "false"; null when the user never chose. */
export const readInspectorPreference = (
  stored: string | null,
): boolean | null =>
  stored === "true" ? true : stored === "false" ? false : null;

export const resolveInspectorEnabled = (
  storedPreference: boolean | null,
  isDev: boolean,
): boolean => storedPreference ?? isDev;

export const resolveInspectorEmissionEnabled = (
  isDev: boolean,
  liveEnabled: boolean,
  logsEnabled: boolean,
): boolean => isDev || liveEnabled || logsEnabled;
