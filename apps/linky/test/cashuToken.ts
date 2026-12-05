/** A parseable v3 token of 21 sat: `cashuA` and the base64url of its JSON. */
export const testTokenText = `cashuA${btoa(
  JSON.stringify({
    token: [
      {
        mint: "https://mint.example",
        proofs: [
          {
            id: "009a1f293253e41e",
            amount: 21,
            secret: "secret-a",
            C: `02${"ab".repeat(32)}`,
          },
        ],
      },
    ],
  }),
)
  .replace(/\+/g, "-")
  .replace(/\//g, "_")
  .replace(/=+$/, "")}`;
