import { requireNativeModule, type NativeModule } from "expo";
import { Platform } from "react-native";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";

export interface Share {
  readonly target: string | null;
  readonly text: string;
  readonly files: readonly {
    uri: string;
    name: string | null;
    type: string;
    size: number;
  }[];
}

declare class LinkySharing extends NativeModule<{ onShare: () => void }> {
  takeShare(): Promise<Share | null>;
  discard(): void;
  syncSuggestions(
    targets: readonly { id: string; name: string }[],
  ): Promise<void>;
  setContext(json: string | null): void;
  sent(pubkey: string): Promise<void>;
}
export const sharing = requireNativeModule<LinkySharing>("LinkySharing");
export const reportSuggestionFailure = () =>
  reportAppLog({
    tag: "sharing.suggestionsFailed",
    summary: "Could not update share suggestions",
    payload: {},
  });
export const forgetShares = () => {
  if (Platform.OS === "android") {
    sharing.discard();
    void sharing.syncSuggestions([]).catch(reportSuggestionFailure);
  } else sharing.setContext(null);
};
export const reportSent = (pubkey: string) => {
  if (Platform.OS === "ios")
    void sharing.sent(pubkey).catch(reportSuggestionFailure);
};
