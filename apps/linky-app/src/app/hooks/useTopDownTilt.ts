import { useTopDownTilt as useTopDownTiltFrom } from "@linky-fit/linky-core/react/useTopDownTilt";
import { subscribeBrowserGravityY } from "../../platform/deviceMotion";

/** Reports transitions of the phone being held top-down, from the browser's motion events. */
export const useTopDownTilt = ({
  enabled,
  onChange,
}: {
  enabled: boolean;
  onChange: (topDown: boolean) => void;
}): void =>
  useTopDownTiltFrom({
    enabled,
    onChange,
    subscribeGravityY: subscribeBrowserGravityY,
  });
