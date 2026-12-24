# PR review reports

Steammy reviewers need to see changed code and architecture before deciding which invariants to check. The first rollout reports changes without enforcing policy, sending code to a model or modifying release gates.

## Approaches

Use the two official integrations to evaluate their separate comments. A combined comment would require a custom formatter. Artifacts alone would make changes harder to find in the review thread.

## Design

Sem updates its own comment on writable PRs. Projections extracts on pull requests and main pushes with read-only access. The official follow-up workflow on main compares stored artifacts and publishes a comment without running PR code. Keep both reports optional and separate from Build and Release. For PR #66 only, compare both revisions using the new definitions and label the manual preview. Future rules or AI reviews can consume structured output separately.
