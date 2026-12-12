# @linky-fit/ui

Tamagui design system shared across Expo (React Native) and web (react-native-web). Ships TypeScript source.

## Setup

Wrap the app in `UIProvider` with `mode="light" | "dark"` (or `mode="dark" brand="fazole"` for fazole's gold-on-black theme).

- **Expo**: load `Manrope_400Regular`, `Manrope_600SemiBold`, `Manrope_700Bold` via `@expo-google-fonts/manrope`.
- **Vite**: add `linkyUi()` from `@linky-fit/ui/vite` before `@vitejs/plugin-react-swc`, import `@linky-fit/ui/manrope.css`, and style `[data-safe-area="top"|"bottom"]` with `env(safe-area-inset-*)`.

## Exports

- `.` — all components, icons (`icons`), hooks, and tokens
- `./tokens` — design tokens and themes without React/Tamagui
- `./manrope.css` — self-hosted Manrope font faces
- `./vite` — Vite plugin for react-native-web resolution

See `apps/ui-book` for the interactive catalog of every component and token scale.
