import React from "react";

export const useArmedAction = (onArm?: () => void) => {
  const [armed, setArmed] = React.useState(false);
  React.useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), 5_000);
    return () => clearTimeout(id);
  }, [armed]);
  const confirm = (action: () => void) => {
    if (!armed) {
      setArmed(true);
      onArm?.();
      return;
    }
    setArmed(false);
    action();
  };
  return { armed, confirm };
};
