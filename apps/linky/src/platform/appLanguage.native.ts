import { deviceLanguage } from "./deviceLanguage";

let shown = "";

/** Makes the UI language what formatting falls back to. */
export const showAppLanguage = (lang: string): void => {
  shown = lang;
};

/** The UI language once the app shows one, else the OS's. */
export const formattingLanguage = (): string => shown || deviceLanguage();
