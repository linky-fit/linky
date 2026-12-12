import { createContext, useEffect, useState } from "react";
import type { View } from "react-native";
import {
  cancelAnimation,
  makeMutable,
  useAnimatedRef,
  type AnimatedRef,
  type SharedValue,
} from "react-native-reanimated";

export interface MessageLiftFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export interface MessageLiftPoint {
  readonly x: number;
  readonly y: number;
}
export interface MessageLiftHold {
  readonly id: number;
  readonly liftKey: string;
  readonly bubble: MessageLiftFrame;
  readonly row: MessageLiftFrame;
  readonly origin: MessageLiftPoint;
  readonly host: {
    readonly pageX: number;
    readonly pageY: number;
    readonly width: number;
    readonly height: number;
  };
}
export interface MessageLiftSource {
  readonly hold: MessageLiftHold;
  readonly row: AnimatedRef<View>;
}
export interface MessageLiftFinger {
  readonly x: number;
  readonly y: number;
  readonly down: boolean;
  readonly canceled: boolean;
}

export interface MessageLift {
  readonly frameOffsetY: SharedValue<number>;
  readonly active: SharedValue<boolean>;
  readonly progress: SharedValue<number>;
  readonly hostView: AnimatedRef<View>;
  readonly source: SharedValue<MessageLiftSource | null>;
  readonly liftedKey: SharedValue<string | null>;
  readonly finger: SharedValue<MessageLiftFinger | null>;
  readonly swipeAnchor: SharedValue<MessageLiftPoint | null>;
  readonly swipeTravel: SharedValue<number>;
  readonly swipeArmed: SharedValue<boolean>;
}

export function useMessageLift(): MessageLift {
  const hostView = useAnimatedRef<View>();
  const [lift] = useState<MessageLift>(() => ({
    hostView,
    frameOffsetY: makeMutable(0),
    active: makeMutable(false),
    progress: makeMutable(0),
    source: makeMutable<MessageLiftSource | null>(null),
    liftedKey: makeMutable<string | null>(null),
    finger: makeMutable<MessageLiftFinger | null>(null),
    swipeAnchor: makeMutable<MessageLiftPoint | null>(null),
    swipeTravel: makeMutable(0),
    swipeArmed: makeMutable(false),
  }));
  useEffect(
    () => () => {
      cancelAnimation(lift.progress);
      cancelAnimation(lift.swipeTravel);
    },
    [lift],
  );
  return lift;
}

export const MessageLiftContext = createContext<MessageLift | null>(null);
