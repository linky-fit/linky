# Reactions

`Reactions.react(ReactionDraft)` (two-copy, also via `Outbox` as `reaction`) and `Reactions.retract(RetractionDraft)` (direct two-copy). Inbound facts: `ReactionAdded`, `OwnReactionConfirmed`, `ReactionRetracted`, `OwnRetractionConfirmed`.

## Wire format

- Kind 7 (reaction): `["p", targetAuthor]`, `["p", to]`, `["p", author]`, `["e", target]`, `["k", "14" | "15"]`, `["client", clientId]`, content = `emoji`.
- Kind 5 (retraction): `["p", to]`, `["p", author]`, one `["e", reactionId]` per id, `["client", clientId]`, empty content (no chat `k` tag).
