const proof = {
  id: "009a1f293253e41e",
  amount: 21,
  secret: "secret-a",
  C: `02${"ab".repeat(32)}`,
};
const json = JSON.stringify({
  token: [{ mint: "https://mint.example", proofs: [proof] }],
});
export const testTokenText = `cashuA${btoa(json).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
