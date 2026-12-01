import { useState } from "react";

/** `value`, except that a change waits while `held` is true, as a payment screen's details wait for the request in flight. */
export const useHeldWhile = <A>(value: A, held: boolean): A => {
  const [shown, setShown] = useState(value);
  if (!held && shown !== value) setShown(value);
  return held ? shown : value;
};
