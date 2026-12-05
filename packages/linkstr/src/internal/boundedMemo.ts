/**
 * `compute`'s answer remembered per input for up to `capacity` inputs; the
 * input past that starts the memory over. A null answer is not remembered,
 * so an input `compute` rejects is not kept. `compute` must be pure.
 */
export const boundedMemo = <A extends NonNullable<unknown>>(
  compute: (input: string) => A | null,
  capacity: number,
): ((input: string) => A | null) => {
  const answers = new Map<string, A>();
  return (input) => {
    const known = answers.get(input);
    if (known !== undefined) return known;
    const answer = compute(input);
    if (answer === null) return null;
    if (answers.size >= capacity) answers.clear();
    answers.set(input, answer);
    return answer;
  };
};
