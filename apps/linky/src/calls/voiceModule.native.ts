import { requireNativeModule, type NativeModule } from "expo";

export interface Action {
  kind: string;
  id: string;
  wrapId: string;
}
declare class LinkyVoice extends NativeModule<{
  onAction: () => void;
  onToken: () => void;
}> {
  canShowFullScreen(): Promise<boolean>;
  openCallAccess(): Promise<void>;
  cacheAvatar(tag: number, key: string): Promise<void>;
  chooseAudio(): Promise<void>;
  disable(): Promise<void>;
  drain(): Promise<Action[]>;
  token(): Promise<string | null>;
  show(
    id: string,
    name: string,
    phase: string,
    incoming: boolean,
    muted: boolean,
    avatar?: string,
  ): Promise<void>;
  end(id: string): Promise<void>;
}

export const voice = requireNativeModule<LinkyVoice>("LinkyVoice");
