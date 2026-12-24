# PR reports implementation plan

**Goal** Give reviewers separate Sem and Projections reports.
**Architecture** Isolate each report from release CI and separate extraction from publishing.
**Tech stack** GitHub Actions, Sem and GitHub Projections.
**Spec** [PR review reports](../specs/2026-12-24-pr-reports-design.md)

## Global constraints

No required checks, secrets for extraction, model calls or changes to main.

## Review focus

Verify job permissions, workflow names, version pins and baseline availability.

## Rollout

- [ ] Check that the three workflow files are absent. Add sem.yml for same-repository PRs with write access limited to PR comments and read access to code. Skip Dependabot where the token is read-only.
- [ ] Add projections.yml for PR and main extraction and projections-pull-request.yml for the official workflow_run publisher. Validate YAML and job permissions before pushing.
- [ ] Check the Sem comment, extraction artifact and existing checks on #66. Run projections compare with the head definitions for all eight projections and post a labeled preview. Verify the official publisher on a subsequent PR after main has a baseline.
