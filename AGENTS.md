# AGENTS.md

Steammy is a Discord bot (NestJS + Necord + TypeORM/Postgres) that announces
free game offers from Xbox Game Pass and Epic Games. Entry points:
`src/main.ts` → `src/app.module.ts`; features live in `src/modules/*`.

## Commands

CI (`.github/workflows/build.yml`) runs these in order — run all of them before pushing:

```bash
npx prettier --check "src/**/*.ts" "test/**/*.ts"
npm run type:check
npm run lint
npm run build
npm run test -- --coverage
npm run db:e2e:setup
npm run test:e2e -- --coverage
```

- `npm run lint` is the CI lint command: type-aware oxlint (`--type-aware`),
  read-only — it never rewrites files. `npm run format` is the writer.
- `npm run format` writes Prettier output over `src/` and `test/`.
- CI runs unit tests as `npm run test -- --coverage` and e2e as
  `npm run test:e2e -- --coverage` — the plain suites with coverage passed
  through as an argument (no `:cov` wrapper scripts). CI provisions the
  dedicated E2E database with `npm run db:e2e:setup` before the e2e run,
  then uploads `coverage/lcov.info` and `coverage-e2e/lcov.info` respectively.
  Codecov merges the two uploads into one report per commit. Uploads are
  informational — `fail_ci_if_error: false` plus `codecov.yml` statuses keep
  CI green and unblocked regardless; the steps only report once the
  `CODECOV_TOKEN` secret is set.
- `npm install --ignore-scripts` is required. necord's postinstall crashes on
  Windows; CI uses `npm ci --ignore-scripts` on Linux too.
- Node: `.nvmrc` pins `24.21.0`; `engines` sets the floor at `>=24.15.0`.
- Line endings: `.gitattributes` forces `eol=lf`. If your editor or a tool
  rewrites files to CRLF, `prettier --check` fails on every file while `lint`
  still passes (oxlint does not check formatting). Fix the line endings, not
  the Prettier config.

## Tests

- Unit specs are colocated in `src/**/*.spec.ts`. The unit suite includes only
  `**/*.spec.ts`, so a spec under `test/` is invisible to `npm test`, and the
  e2e suite includes only `**/*.e2e-spec.ts`.
- E2E specs are `test/**/*.e2e-spec.ts` (`npm run test:e2e`).
- Focus one: `npm test -- game-embed` (path) or `npm test -- -t "name"`.
- `tsconfig.build.json` excludes `**/*spec.ts`, so specs never reach `dist/` —
  but `tsc --noEmit -p tsconfig.json` _does_ typecheck them. `type:check` is the
  only gate for spec files.
- Unit specs construct services directly (`new GameEmbedService()`), no Nest
  testing module. E2E uses `Test.createTestingModule`; `test/health.e2e-spec.ts`
  needs neither a database nor a Discord token, but `test/broadcast.e2e-spec.ts`
  and `test/sync.e2e-spec.ts` boot the real `DatabaseModule` +
  `PlatformsModule` against the compose PostgreSQL server's dedicated test
  database (`steammy_test`, same `database` service as development, port
  5432). Provision it with `docker compose up -d --wait database` then
  `npm run db:e2e:setup` before `npm run test:e2e` — setup creates the
  database and schema and applies migrations; Nest's `ConfigModule`
  loads the committed, test-only `.env.test` file for database settings and a
  dummy `BOT_TOKEN`, and Vitest has no environment-mutating setup file.
  Outbound boundaries are mocked and nothing else: a fake `Client` provided
  from a `@Global()` test module (mirroring how
  Necord provides the real one), and MSW answering the storefront HTTP for the
  sync spec (`onUnhandledRequest: 'error'` — a request no handler matches
  fails the test). Raw SQL in tests must be schema-qualified by hand
  (`"steammy_bot".…`) — TypeORM only qualifies SQL it generates itself.
  `vitest.config.e2e.ts` sets `fileParallelism: false` so migrations never
  race.
- `tsx` transpiles without typechecking, so `npm run typeorm` and
  `npm run db:init` do not typecheck. Run `type:check` separately.

## Database

- Schema `steammy_bot` is hardcoded in `src/config/database.config.ts`
  (`DATABASE_SCHEMA`) on purpose, so the schema literal baked into generated
  migrations is identical in every environment. Do not make it configurable.
- `synchronize` is never used; schema changes go through migrations only.
- `npm run db:init` is a prerequisite, not a convenience: `create-schema.ts`
  creates the logical database (when missing) and the Postgres schema;
  TypeORM creates neither, it only creates the `migrations` table _inside_
  that schema. Run it once per database before any `migration:run`.
- `npm run migration:generate` diffs entities against the **live** database. Run
  it against a fully migrated DB or it emits a wrong migration.
- Nest sets `migrationsRun: true` (`src/database/database.module.ts`), so the app
  auto-migrates on boot. The TypeORM CLI does not.

**A new entity must be registered twice**: in the `src/database/entities/index.ts`
barrel _and_ in the `entities` array in `src/database/data-source-options.ts`.
Miss the array and the entity is invisible to both Nest and the CLI.

## Adding a platform

**Registry-driven — follow `docs/platform-integration.md`**, the step-by-step
integration guide (spec `003-easy-add-platform`). Touch points: platform
components under `src/gamesources/<name>/` (api + mapper + repository
with a pure pending-criteria function, plus its eligibility spec, and a
`defineGameSource(...)` declaration whose `platform` literal is the key) →
entity → `entities/index.ts` **and**
`data-source-options.ts` → migration → one line in the central list
`src/gamesources/index.ts`. That list is the source of truth: the
`GamePlatformType` union, `gameSourceNames`, and the Discord `choices` in
`platform-option.dto.ts` all derive from it, so no other file is edited.

There is no per-platform cron, broadcast method, or admin branch:
`PlatformScheduler` iterates the `PLATFORM_REGISTRY` and `AdminCommands`
resolves runtimes from it — adding a platform never edits generic code.
`specs/003-easy-add-platform` records the plan this tree implemented
(STE-1); its plan doc was retired post-implementation (FR-009). The
"Do Not Over-Abstract" constraint still governs the next platform:
abstraction stops at what the second platform actually needs.

## Changing the toolchain

**`specs/002-nest12-esm-toolchain` records the Nest 12 migration.** It has
been implemented and merged in PR #20: the tree is native ESM
(`"type": "module"`), tested with Vitest, linted with type-aware oxlint, and
the TypeORM CLI runs through `tsx`. The builder stayed on plain `tsc`:
Rspack was evaluated and rejected on 2026-09-29 (decision recorded in
`specs/002-nest12-esm-toolchain/spec.md`), so there is no bundler, no
`tsconfig.migrations.json`, and no two-step `build` —
`dist/database/migrations/*.js` keeps coming from the standard build.

One hazard worth knowing before you touch anything here:

- Every relative import carries an explicit extension — `.js` for concrete
  files, `/index.js` for barrel files (currently `src/config/index.ts` and
  `src/database/entities/index.ts`). Keep them that way: an extensionless
  relative import breaks at runtime, not at typecheck.

This work is independent of the platform work
(`specs/003-easy-add-platform`); a commit containing both is
unreviewable.

The plan's delivery-ordering bug is **fixed**: nothing writes
`game.broadcasted = true` before `send()` anymore — `GenericPlatform` marks a
game only after `BroadcastService.send()` reports success
(`delivered > 0 || subscribers === 0`), and a total failure leaves it pending
for the next pass. Keep that ordering intact (Constitution II).

Constitution II (4.0.0) carries **one narrow carve-out**: the operator-invoked
`/dev sync` and `/dev broadcast` commands may mark rows announced without a
send, but only when their reply states how many rows were suppressed, and only
under an operator invocation — never from the scheduler. Nothing else is
exempt: the scheduled pass and `/broadcast` still mark only after an
acknowledged send, and a suppression that goes unreported is a defect.

## Conventions that differ from defaults

- `tsconfig.json` sets `strict: false` but enables `strictNullChecks`,
  `noImplicitAny`, and `strictBindCallApply` individually. Neither fully strict
  nor fully loose — don't assume either.
- oxlint runs type-aware through `oxlint-tsgolint` (the `--type-aware` flag on
  `npm run lint`); `tsc` (`npm run type:check`) remains the type authority.
  `no-unsafe-*` are warnings, not errors, because `object-mapper`'s mapping
  schema is untyped. 22 warnings on a clean tree is normal; do not try to
  clear them.
- Necord: there is no manual slash-command registration anywhere in `src/` and
  none is needed. Handlers come from `@SlashCommand()` on classes listed in a
  module's `providers`, using `@Context()` and `@Options()` with a DTO class for
  options. discord.js `Client` is injectable anywhere without importing
  `BotModule` — Necord provides it globally, so don't add a `BotModule` import
  to wire it up.
- `envSchema` (`src/config/env.schema.ts`) must stay `.passthrough()`:
  `ConfigModule` hands it all of `process.env`, so a strict object would reject
  `PATH`/`USERNAME` and block startup.
- `NODE_ENV` deliberately has no default, so an unset `NODE_ENV` never behaves
  like development. Necord's dev-gateway registration is gated on it plus
  `TEST_GUILD_ID`.
- `dotenv` is a declared dependency (`dependencies`), used by every CLI
  entrypoint that runs outside Nest: `src/database/data-source.ts`,
  `src/database/scripts/create-schema.ts`, and the `src/dev/*` commands,
  which follow the same `loadEnv()` pattern. (An older note claiming it was
  only hoisted transitively was corrected by spec 005 / T035.)
- Catalog `price` and `size` are `bigint`, so pg returns them as strings — wrap
  in `Number()` before arithmetic, as `game-embed.service.ts` does. Prices are
  stored in cents.
- The TypeORM CLI entrypoints call `loadEnv()` themselves because they run
  outside Nest; the Nest path loads `.env` via `ConfigModule`. Keep that split.

## Deploy

Merges to `main` deploy themselves **when the change is releasable**.
`.releaserc.json` releases only on `feat` (minor), `fix`/`perf`/`revert`
(patch), and breaking changes (major); `chore`/`docs`/`ci`/`test` merges run CI
but produce no release, so the `publish` job's
`new_release_published == 'true'` guard skips the build and deploy. Do **not**
reintroduce catch-all release rules (`"type": "*"`, `"header": "**"`,
`"message": "{*,**}"`) — they made every merge cut a patch release and redeploy
an unchanged bot. Dependabot (`/.github/dependabot.yml`) opens grouped weekly
npm PRs and monthly GitHub Actions/Docker PRs as `chore(deps…)` commits — the
scoped `deps*` rule in `.releaserc.json` is what makes those merges release a
patch and deploy, while plain `chore` merges do not. Remove neither half
without the other, and do not add Renovate alongside it (duplicate PRs).
`release.yml` chains `ci` (the `build.yml` workflow via
`workflow_call`) → `release` (semantic-release; version inferred from the change; creates the
`v*.*.*` tag, GitHub Release, and notes) → `publish` (calls `deploy.yml` via `workflow_call`),
which
builds a multi-arch (`linux/amd64`, `linux/arm64`) image, pushes to `ghcr.io/<repo>`
with a provenance attestation, and pings a Coolify webhook. Hand-pushed tags and
manual dispatches trigger nothing: `deploy.yml` has no tag or `workflow_dispatch`
triggers, and `build.yml` no longer runs on push to `main` (it keeps its PR/dispatch
triggers). There is no npm publish step.

The Dockerfile never copies `.env`: secrets reach the deployed container as
injected environment, never as a committed or baked-in file. `.env.prod` is
gitignored. Migrations run at container boot, so deploys have no separate
migrate step. `docker-compose.yml` is local-development only — it provides
the Postgres service for the dev/e2e path and has no `app` service; the bot
is never run from compose.

## Spec-driven workflow

This repo uses GitHub Spec Kit (`.specify/`, `.opencode/commands/`). Work flows
through `/speckit.constitution` → `.specify` → `.plan` → `.tasks` →
`.implement` → `.converge`; artifacts land in `specs/<branch>/`. The bundled
scripts are bash (`--script sh`) and need `bash`, `git`, and `jq` on PATH — keep
them that way rather than porting them to PowerShell.

Codex is the default Spec Kit integration. OpenCode remains installed.
In Codex, invoke skills from `.agents/skills/` with `$speckit-specify`,
`$speckit-plan`, and so on. For the OpenCode commands shown here, replace
the leading slash with `$` and dots with hyphens. For example,
`/speckit.bug.assess` becomes `$speckit-bug-assess`. The two Linear skills
read their instructions from the corresponding files in `.opencode/commands/`.

**Installed extensions** (`specify extension list`; sources in
`.specify/extensions/<id>/`, commands materialized into `.opencode/commands/`):
`bug` provides `/speckit.bug.assess` → `.fix` → `.test`, a per-bug triage loop
writing `.specify/bugs/<slug>/{assessment,fix,test}.md`; `assess` provides
`/speckit.assess.intake` → `research` → `define` → `shape` → `decide`, writing
`.specify/assessments/<slug>/`, where a _go_ verdict hands off to
`/speckit.specify` and a _kill_ closes the idea. Neither registers hooks, so the
Linear block below is unaffected. Beware: `specify extension add/update`
rewrites `.specify/extensions.yml` — it strips the comment header and reflows
the hook block — so restore the original content (keeping only the appended
`installed:` / `settings:` keys) instead of committing the CLI's formatting.
`.specify/extensions/.cache/` is a download cache and is gitignored.

**Linear is the tracker of record.** `.specify/extensions.yml` wires the
lifecycle to the Linear MCP: `after_tasks` → `/speckit.taskstolinear` (pushes
`tasks.md` tasks as subtasks of the feature's `STE-x` issue, deduping by
`T\d{3,}` ID), and `before_implement` / `after_implement` / `after_converge` →
`/speckit.linear-status <mode>` (status transitions + progress comments;
`converged` closes the issue only when every task checkbox is checked). Both
commands resolve the parent issue from the **`STE-x` key in the branch name**
and fall back to the `steammy-bot` project — never guess an issue. PR linking
and branch-driven transitions come from Linear's native GitHub integration, so
name feature branches with the `STE-x` key. `/speckit.taskstoissues` creates
_GitHub_ issues instead; do not run it alongside `taskstolinear` for the same
`tasks.md` — the two trackers will drift.
