import { act } from "react";

export const press = (el: HTMLElement | null) =>
  act(async () => {
    el?.click();
    await Promise.resolve();
  });

export const buttonNamed = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll<HTMLElement>("button")].find(
    (b) => b.textContent?.trim() === name,
  ) ?? null;
