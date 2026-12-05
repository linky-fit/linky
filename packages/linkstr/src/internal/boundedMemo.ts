/**
 * `compute`'s answer remembered per input for up to `capacity` inputs; the
 * input past that starts the memory over. `compute` must be pure.
 */
export const boundedMemo = <A extends NonNullable<unknown> | null>(
  compute: (input: string) => A,
  capacity: number,
): ((input: string) => A) => {
  const answers = new Map<string, A>();
  return (input) => {
    const known = answers.get(input);
    if (known !== undefined) return known;
    const answer = compute(input);
    if (answers.size >= capacity) answers.clear();
    answers.set(input, answer);
    return answer;
  };
};
