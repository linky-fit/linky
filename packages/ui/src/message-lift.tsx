import { createContext, useMemo } from "react";
import type { View } from "react-native";
import {
  useAnimatedRef,
  useSharedValue,
  type AnimatedRef,
  type SharedValue,
} from "react-native-reanimated";

/** A view's frame relative to the conversation's `MessageContextMenu`. */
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

/** A completed hold, measured on the UI thread in the frame it completed. */
export interface MessageLiftHold {
  /** Tells this hold from an earlier hold of the same message. */
  readonly id: number;
  readonly liftKey: string;
  /** The visible bubble, the part that shrank under the finger. */
  readonly bubble: MessageLiftFrame;
  /** The whole row around it, which the lifted copy is drawn at. */
  readonly row: MessageLiftFrame;
  /** Where the finger was as the hold completed. */
  readonly origin: MessageLiftPoint;
  /** The host's own frame in the window, which the other frames are relative to. */
  readonly host: {
    readonly pageX: number;
    readonly pageY: number;
    readonly width: number;
    readonly height: number;
  };
}

export interface MessageLiftSource {
  readonly hold: MessageLiftHold;
  /** The held row, measured again when its copy returns to it. */
  readonly row: AnimatedRef<View>;
}

/** The finger that completed a hold, in window coordinates, until it lifts. */
export interface MessageLiftFinger {
  readonly x: number;
  readonly y: number;
  readonly down: boolean;
  /** The system took the touch, so lifting it chooses nothing. */
  readonly canceled: boolean;
}

/**
 * A conversation's lifted-message state on the UI thread, shared by its
 * messages' gestures and its `MessageContextMenu`. Reading it never
 * re-renders anything.
 */
export interface MessageLift {
  /** Added to every measured message's y. On Android, set it to minus `KeyboardChatScrollView`'s top content inset, a native translation that measuring does not see. */
  readonly frameOffsetY: SharedValue<number>;
  /** True from a completed hold until its menu has closed, e.g. for `KeyboardChatScrollView`'s `freeze`. */
  readonly active: SharedValue<boolean>;
  /** The menu's openness from 0 to 1. */
  readonly progress: SharedValue<number>;
  /** The rest is written by `MessageGestures` and `MessageContextMenu` only. */
  readonly hostView: AnimatedRef<View>;
  readonly source: SharedValue<MessageLiftSource | null>;
  /** The message whose lifted copy is up; it hides meanwhile. */
  readonly liftedKey: SharedValue<string | null>;
  readonly finger: SharedValue<MessageLiftFinger | null>;
  /** Where a swiping bubble's left edge was, mid-height, when its swipe began. */
  readonly swipeAnchor: SharedValue<MessageLiftPoint | null>;
  readonly swipeTravel: SharedValue<number>;
  readonly swipeArmed: SharedValue<boolean>;
}

/** Creates a conversation's lift state; pass it to the `MessageContextMenu` that wraps the conversation. */
export function useMessageLift(): MessageLift {
  const hostView = useAnimatedRef<View>();
  const frameOffsetY = useSharedValue(0);
  const active = useSharedValue(false);
  const progress = useSharedValue(0);
  const source = useSharedValue<MessageLiftSource | null>(null);
  const liftedKey = useSharedValue<string | null>(null);
  const finger = useSharedValue<MessageLiftFinger | null>(null);
  const swipeAnchor = useSharedValue<MessageLiftPoint | null>(null);
  const swipeTravel = useSharedValue(0);
  const swipeArmed = useSharedValue(false);
  return useMemo(
    () => ({
      frameOffsetY,
      active,
      progress,
      hostView,
      source,
      liftedKey,
      finger,
      swipeAnchor,
      swipeTravel,
      swipeArmed,
    }),
    [
      active,
      finger,
      frameOffsetY,
      hostView,
      liftedKey,
      progress,
      source,
      swipeAnchor,
      swipeArmed,
      swipeTravel,
    ],
  );
}

export const MessageLiftContext = createContext<MessageLift | null>(null);
