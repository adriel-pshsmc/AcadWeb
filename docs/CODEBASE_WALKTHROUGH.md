# Codebase Walkthrough

This document records file-level data flow and guardrail checks for implementation prompts.
Line ranges refer to the current file contents and should be updated whenever a file changes.

## Prompt 1.1 — Canonical Taxonomy

### `config/taxonomy.js`

#### Line Range & Signature

| Lines | Constant / signature |
|---|---|
| 1–17 | `ACADEMIC_SUBJECTS` — exported array of 14 consolidated PSHS Grades 7–10 subjects |
| 19–36 | `INTERNATIONAL_OLYMPIADS` — exported array of 14 `{ code, name, localOrg }` records |
| 38–52 | `MATERIAL_CATEGORIES` — exported category map with labels and maker-point weights |
| 54–59 | `module.exports` — CommonJS export of the three constants |

This file defines constants only; it has no functions, request inputs, database access, or DOM bindings.

#### Purpose & Data Flow

- `ACADEMIC_SUBJECTS` supplies canonical academic discipline choices to downstream forms and filters.
- `INTERNATIONAL_OLYMPIADS` supplies canonical Olympiad codes, display names, and known local training-group mappings. `localOrg: null` means the project baseline did not specify a mapping; consumers should not treat it as an invented affiliation.
- `MATERIAL_CATEGORIES` maps stable category keys to human-readable labels and potential maker points. The point values are not awarded here; the panel qualification and points engine govern when they are applied.
- `module.exports` makes these values available to Node.js/Express modules such as validators, controllers, and EJS route data.

#### Governance/Guardrail Verification

- The academic and Olympiad lists each contain 14 entries; no Philosophy Olympiad is included.
- Category keys are `self_written_material`, `self_written_exam`, and `solution_key`, weighted 15, 25, and 10 points respectively.
- No SQL is executed in this file. Database consumers must use prepared statements.
- No input validation is performed here. Request validation remains the responsibility of manual `if/else` checks in `middleware/validate.js`.
- The taxonomy contains no user identity data and performs no anonymity masking. Public attribution masking remains the responsibility of the relevant output/controller layer.
- Point values are metadata only; qualification is required before maker points are granted.

## Prompt 1.2 — Database Schema and Seed Data

### `db/init.js`

#### Line Range & Signature

| Lines | Constant / function / schema |
|---|---|
| 1–23 | Dotenv initialization, libSQL client and runtime imports, taxonomy imports, and local fallback path |
| 25–163 | `SCHEMA_STATEMENTS` — table definitions for users, papers, reviews, evaluations, forum, ladders, and badges |
| 165–335 | `createSeedStatements(db)` — parameterized async SQL operations using `db.execute({ sql, args })` |
| 337–589 | Sample scholar, title, badge, paper, review, evaluation, thread, comment, and badge-award data |
| 591–599 | `requireUserId(statements, username)` — asynchronously resolves a sample user or throws |
| 601–609 | `requirePaperId(paperIds, paperKey)` — resolves a seeded paper from its stable key or throws |
| 611–630 | `validateSeedTaxonomy()` — checks sample disciplines and categories against `config/taxonomy.js` |
| 632–757 | `seedDatabase(db)` — asynchronously inserts demo records in foreign-key dependency order |
| 759–840 | `recalculateSeedStandings(db)` — derives maker/proofreader totals and titles from qualified source rows |
| 842–851 | `createLocalClient(databasePath)` — creates an isolated libSQL client for a file or in-memory database |
| 853–864 | `getDefaultDatabaseTarget()` — reports Turso when real credentials are configured, otherwise the local archive path |
| 866–909 | `initializeDatabase(databasePath)` — enables and verifies foreign keys, then creates, seeds, recalculates, and checks within a write transaction |
| 912–928 | `runInitializer()` — executes the CLI workflow, reports errors, and closes the shared client |
| 930–932 | `module.exports` — exports `initializeDatabase` for setup scripts and isolated tests |

#### Purpose & Data Flow

- Running `npm run init-db` loads `.env` and initializes Turso when both non-placeholder cloud credentials are configured; otherwise it initializes the local `db/archive.db`. Importing the module does not initialize a database as a side effect. Tests and setup scripts may pass a separate file path or `:memory:` to `initializeDatabase`.
- `initializeDatabase` enables and verifies SQLite foreign-key enforcement before opening a write transaction. It creates all tables, inserts sample rows, recalculates seed-user standings, checks foreign-key integrity, and commits atomically; failures roll the transaction back and are reported by the CLI with a non-zero exit status.
- `createSeedStatements` uses parameterized asynchronous `db.execute({ sql, args })` calls. Seed values are passed as arguments; no seed data is interpolated into SQL.
- Seed user and badge inserts are repeat-safe. Seed papers, threads, and comments are checked by stable author/title or body/target combinations; unique constraints protect reviews, evaluations, titles, and badge awards.
- `seedDatabase` inserts parent rows before dependent rows, resolves actual database IDs by unique usernames/titles, and throws explicitly if a required seed row cannot be resolved. `recalculateSeedStandings` applies category weights only to qualified papers, awards two proofreader points for each verified helpful review, and selects the highest matching title from `titles_catalog`.
- `validateSeedTaxonomy` prevents sample paper disciplines/categories from drifting away from `config/taxonomy.js`.
- The sample users have `NULL` password hashes and are not usable as login accounts. Qualified sample papers have positive community feedback and qualifying panel scores; pending and needs-revision examples remain available for lifecycle display.
- Seeded committee/training-group affiliations remain account data; they are not used as platform branding.

#### Governance/Guardrail Verification

- `PRAGMA foreign_keys = ON` is set and verified before schema/seed work; user, paper, review, panel, thread, comment, title, and badge relations use foreign keys. A final `PRAGMA foreign_key_check` runs before commit.
- Database reads and writes in the seed pipeline use parameterized libSQL `execute` calls; no request-provided values are accepted by this initializer.
- Table checks constrain role, track, category, verdict, status, point ranges, rubric ranges, boolean flags, and valid comment target shape.
- Sample author, reviewer, panelist, and comment identities are stored privately by foreign-key ID. Anonymous sample rows carry a public alias; public masking remains a responsibility of controllers/views and is not implemented by database initialization.
- The seed data does not implement manual request validation, peer-review status transitions, or qualification decisions. Those remain application/controller responsibilities. Runtime controllers and the points engine use asynchronous libSQL; uploads use Vercel Blob with local `/uploads/` fallback for legacy records.
- Initialization recomputes demo standings after inserting qualified papers, verified helpful reviews, and the title catalog; maker points derive only from qualified materials, and proofreader points derive only from verified helpful reviews.

## Prompt 1.3 — Server Bootstrap and Manual Validation

### `middleware/validate.js`

#### Line Range & Signature

| Lines | Function / signature |
|---|---|
| 1–8 | Imports canonical academic, Olympiad, and material-category taxonomy |
| 11–27 | `normalizeAnonymousFlag(body, errors)` — normalizes supported checkbox values |
| 29–47 | `isIntegerInRange(value, minimum, maximum)` — validates numeric form fields |
| 50–58 | `finishValidation(req, res, next, errors)` — returns 400 errors or continues |
| 61–108 | `validatePaperDeposit(req, res, next)` — validates title, track, discipline, category, abstract, and anonymity |
| 111–142 | `validatePeerReview(req, res, next)` — validates verdict, accuracy/clarity scores, feedback, and anonymity |
| 145–161 | `validatePaperRevision(req, res, next)` — validates revised manuscript text |
| 165–210 | `validatePanelEvaluation(req, res, next)` — validates organization, rubric scores, decision, and revision remarks |
| 214–241 | `getCommentTargets(req, body)` — resolves comment targets from form fields and route params |
| 245–296 | `validateThreadOrComment(req, res, next)` — validates thread content/discipline or a single comment target |
| 298–305 | `module.exports` — exposes the route middleware functions |

#### Purpose & Data Flow

- Route handlers pass parsed request bodies through the relevant validator before reaching controllers.
- Multipart deposit routes must run Multer before `validatePaperDeposit`; the global parsers intentionally handle only URL-encoded and JSON bodies.
- Paper validation restricts academic disciplines to `ACADEMIC_SUBJECTS`, Olympiad disciplines to configured Olympiad codes, and categories to keys in `MATERIAL_CATEGORIES`.
- Peer-review and panel scores accept integer values from 1 through 5. Verdicts and decisions are restricted to the domain's supported values.
- Panel evaluation validation requires a non-empty organization affiliation and constrains its length; the panel controller verifies the selected value against the member's assigned tags.
- Revision validation accepts an optional text body (up to 1,000,000 characters); the paper controller additionally requires revised text or a replacement document/media file.
- Thread validation uses the canonical academic and Olympiad taxonomies. Comment requests must resolve to exactly one positive integer paper or thread ID; the controller verifies that target exists.
- Anonymous checkbox values are normalized to a boolean in `req.body.is_anonymous`, so downstream persistence does not have to interpret browser checkbox strings.
- Invalid submissions receive HTTP 400 JSON with a field-oriented `errors` array. Valid submissions receive `req.validationErrors = []` and continue with `next()`.

#### Governance/Guardrail Verification

- All request checks use explicit manual `if/else` logic; no Joi, Zod, or other schema-validation package is used.
- No SQL is executed by middleware. Controllers remain responsible for parameterized database calls, authentication/authorization, target existence, and persisted records.
- `validatePanelEvaluation` validates data shape only. The panel controller must still enforce the rubric average, peer-review consensus, and revision-request threshold before qualification.
- The validators normalize anonymity choices but do not mask author fields in responses; public identity masking belongs to the controller/view output path.
- Peer-review ownership, duplicate reviews, `panel_member` role checks, review-state transitions, and point/title calculations are not decided from untrusted form data here.

### `app.js`

#### Line Range & Signature

| Lines | Function / signature |
|---|---|
| 1–27 | Strict mode, dotenv initialization, runtime dependencies, libSQL client, feature router imports, and taxonomy imports |
| 28–29 | `ARCHIVE_NAME` and `INSTITUTION_NAME` — canonical platform and governing-institution labels |
| 31–43 | Local database-path check; Turso mode skips the local-file requirement when real cloud credentials are configured |
| 45–60 | Session-secret configuration, including the ephemeral fallback when no secret is configured |
| 61–65 | Express/EJS setup and shared asynchronous `app.locals.db` |
| 67–73 | Static assets and URL-encoded/JSON request parsing |
| 76–88 | `express-session` cookie and session middleware configuration |
| 91–99 | Global `res.locals` branding, current user, and taxonomy values |
| 102–108 | `createPlaceholderRouter(routeName)` — returns explicit 501 responses |
| 114–117 | `routeMounts` list for remaining paper placeholder paths |
| 119–124 | Mount functional homepage, paper, panel, forum, auth, and profile routes |
| 126–128 | Loop mounting remaining modular placeholders |
| 131–133 | Exact `/` placeholder |
| 136–138 | Catch-all 404 response |
| 142–150 | Central async error handler; sends a generic 500 response without leaking database/network details |
| 153–159 | Local-only listener guarded by `require.main === module` |
| 161 | `module.exports = app` — exports Express for Vercel's native serverless adapter |

#### Purpose & Data Flow

- `app.js` shares the configured `@libsql/client` instance from `db/client.js`; local startup requires the initialized archive file, while Turso mode uses configured cloud credentials.
- Express uses EJS as its view engine, serves `public/` and `/uploads`, and parses standard form/JSON bodies before route middleware.
- Session identity flows from `req.session.user` into `res.locals.currentUser`. `ARCHIVE_NAME` is `La Codex Agham`, and `INSTITUTION_NAME` is `the Kamay Agenda`; taxonomy values are made available to every EJS response.
- `routes/papers.js` provides `/compose`, `/papers`, `/papers/:id`, peer-review, and revision handlers; panel, forum, auth, and scholar-profile routers are mounted at `/panel`, `/forum`, `/auth`, and `/scholar`. Only unhandled paper paths still reach a placeholder.
- `app.locals.db` exposes one asynchronous libSQL client to route modules. Direct local execution binds on `0.0.0.0` using `PORT` or `3001`; Vercel imports the exported Express app without opening a listener.

#### Governance/Guardrail Verification

- Local startup fails explicitly if `db/archive.db` is absent; the initializer enables foreign-key enforcement and verifies foreign-key integrity before committing schema/seed changes.
- The local listener is guarded by `require.main === module`; Vercel receives the unstarted Express app through `module.exports`.
- `dotenv` loads local `.env` values before runtime dependencies are initialized; Vercel-provided environment variables remain available through `process.env`.
- A configured production `SESSION_SECRET` must be at least 32 characters. If unset, the app generates an ephemeral process-only secret and logs a warning; deployments should configure a stable secret.
- The built-in `express-session` MemoryStore is explicitly marked as scaffold-only and must be replaced with a persistent store before multi-process deployment.
- Paper lifecycle, forum, panel, auth, and profile routes use session identity and controller checks; async database/network failures flow to the central Express error handler, remaining placeholders do not perform writes, and unknown paths return 404.
- Uploads are stored under the three configured directories with randomized names and constrained file fields/types. Panel qualification and point awards remain outside this controller.
- No session identity is rendered directly by this bootstrap beyond the `currentUser` local. Anonymous masking remains an output-layer responsibility, including the public-record sanitizer used by paper and forum detail controllers.

### Runtime Dependency and Ignore Files

#### Line Range & Signature

| File and lines | Purpose |
|---|---|
| `package.json` 1–21 | Defines `npm run dev`, `npm run init-db`, cloud adapter dependencies, and a patched transitive Zod version |
| `package-lock.json` 1–1712 | Pins the resolved npm dependency tree for repeatable installation; no functions |
| `.gitignore` 1–8 | Excludes installed dependencies, local environment files, the mutable archive, and SQLite sidecars |
| `.env.example` 1–5 | Safe-to-commit local environment template with placeholder values |
| `.env` 1–5 | Local environment values; ignored by Git and currently contains placeholders |

#### Purpose & Data Flow

- `package.json` is the direct dependency manifest used by npm; `package-lock.json` records exact transitive resolutions.
- `dotenv` reads `.env` for local runs. `.env.example` documents the five required variable names and placeholder values; replace placeholders locally only.
- `npm run dev` starts `app.js`, which listens on `PORT` or defaults to port `3001`.
- `npm run init-db` runs the async libSQL initializer. It selects Turso when both non-placeholder cloud credentials are configured and otherwise creates/updates the local `db/archive.db`.
- `.env`, `.env.local`, `/db/archive.db`, and its `-wal`/`-shm`/journal sidecars are ignored; `.env.example` remains available to copy when setting up a new environment.
- `node_modules/` is generated from those manifests and is not source-controlled.

#### Governance/Guardrail Verification

- Runtime dependencies include the locked Express/EJS/session/SQLite stack, Multer, `dotenv`, `@libsql/client`, and `@vercel/blob`.
- The npm override pins `@vercel/cli-config`'s transitive Zod dependency to patched version `4.6.7`.
- No real Turso or Vercel credentials are stored in the template; local secret files and the mutable database are excluded from Git.
- No forbidden framework, ORM, schema-validation library, JWT, or container dependency is introduced.

## Prompt 7.1 — Vercel and Cloud Database Adapters

### `db/client.js`

#### Line Range & Signature

| Lines | Function / signature |
|---|---|
| 1–5 | Strict mode, dotenv loading, and `@libsql/client` import |
| 7–17 | Turso environment values and paired-configuration checks, including example-placeholder handling |
| 19–25 | Partial-configuration check and production guard requiring Turso credentials |
| 27–30 | `clientOptions` — remote Turso settings or local `file:db/archive.db` fallback |
| 32–33 | `module.exports` — configured shared libSQL client |

#### Purpose & Data Flow

- The module loads `.env`, then creates one `@libsql/client` instance from `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`.
- The sample values in `.env` and `.env.example` are treated as unconfigured, so local development falls back to `file:db/archive.db`.
- A partial Turso configuration fails explicitly. Production also fails when the Turso URL/token pair is absent rather than silently selecting a local file.
- `vercel.json` builds `app.js` with `@vercel/node` and the current `public/css` and `public/js` assets with `@vercel/static`; static requests map to those files, while other requests reach `/app.js`.

#### Governance/Guardrail Verification

- The client does not accept request-supplied URLs or tokens; it reads only process environment configuration.
- No real cloud credentials are stored in the repository. Local env files and the mutable SQLite archive remain ignored by Git.
- `app.js`, all controllers, and the points engine share this asynchronous libSQL client. Paper files are stored in Vercel Blob; local `/uploads/` static serving remains only for legacy relative paths.

### `vercel.json`

#### Line Range & Signature

| Lines | Configuration |
|---|---|
| 1–3 | Vercel configuration schema and version |
| 4–13 | `builds` — `app.js` as `@vercel/node` and `public/**` as `@vercel/static` |
| 14–23 | `routes` — serve `/css/*` and `/js/*` from `/public/*`, then route other requests to `/app.js` |

#### Purpose & Data Flow

- The static builder explicitly includes the current CSS and JavaScript assets in deployments with custom builders.
- Static URL prefixes map to the corresponding files under `public/`; the catch-all sends application requests to the Express entry point.

#### Governance/Guardrail Verification

- Route patterns cover the existing `public/css` and `public/js` directories without changing templates or styles.
- Runtime controllers use async libSQL and upload files to Vercel Blob; multipart uploads are capped to fit the serverless request payload limit.

## Prompt 2.1 — Empire Journal Theme

### `public/css/empire-theme.css`

#### Line Range & Signature

| Lines | Styling block |
|---|---|
| 1 | Load-order contract: include Bulma before this theme stylesheet |
| 4–49 | `:root` and `[data-theme="dark"]` — heraldic light/dark palette, semantic colors, shadows, and font tokens |
| 51–139 | Global document and Bulma defaults, themed primary/light controls, select indicators, links, and focus treatment |
| 141–198 | Fluid academic heading scale, Inter UI controls, and JetBrains Mono code/math styling |
| 200–230 | `.empire-header` and sub-elements — symmetrical seal/title/institution layout |
| 232–255 | `.empire-navbar` — theme-aware Bulma navbar surfaces, links, hover, and burger bars |
| 258–275 | `.empire-double-rule`, `.empire-card`, and card-heading framing |
| 278–329 | `.badge-academic`, `.badge-olympiad`, and qualified/pending/revision status banners |
| 332–362 | `.crest-panel-member`, prominent `.ladder-maker`, and subdued `.ladder-proofreader` |
| 365–407 | Scholar profile list styles, centered `.docs-paper-sheet`, and editor toolbar foundation |
| 408–567 | Composer-specific sheet controls, sticky toolbar, Markdown preview, math, problem/proof boxes, thumbnail preview, and filter pills |
| 568–570 | `.tab-panel[hidden]` — ensure Bulma display rules do not reveal inactive tab panels |
| 573–694 | Paper-detail header, tabs, media players, review cards, and revision drawer styling |
| 695–1157 | Homepage, forum, and panel docket cards, controls, statuses, and discussion presentation |
| 1158–1251 | `@media screen and (max-width: 768px)` — narrow-screen header, editor, filters, and tables |
| 1252–1352 | `@media print` — print palette, composer metadata/manuscript layout, and removal of navigation, controls, sidebars, and sheet chrome |

#### Purpose & Data Flow

- Bulma supplies the base component system; this stylesheet is loaded afterward to apply the archive's Empire journal visual identity.
- The light `:root` palette uses Ermine parchment `#F5F0E6`, Imperial Azure ink `#18304F`, subdued heraldic gold `#76570F`, and Azure links `#173C64`. `[data-theme="dark"]` switches to Midnight Azure `#0C1726`, obsidian velvet `#15263D`, ermine text `#F7F1E5`, and muted antique gold `#B99A52`.
- Palette mapping reserves gold for Empire rules, seals, and maker accents; Azure for light-mode emphasis; Gules for Olympiad/revision marks; and distinct green/gold/red foreground-and-surface pairs for qualified, pending, and revision states. Bulma primary/light buttons and select indicators inherit the same Azure/gold tokens; muted text, borders, and focus rings use theme-specific contrast-safe tokens.
- Body, muted, accent, status, and link text colors meet or exceed WCAG AA contrast against their corresponding light/dark surfaces. Typography, mobile rules at 768px, and print rules are unchanged.
- Heading sizes use `clamp()` so serif titles scale between phone and desktop widths. Inter is reserved for controls and UI, while JetBrains Mono styles mathematical and code content.
- Empire header/card/rule classes provide symmetrical framing and double-rule borders. Track seals, review statuses, panel crests, and the two contribution ladders each have distinct visual treatments.
- The mobile breakpoint adjusts header alignment, editor width, toolbar controls, filters, and table overflow for screens at or below 768px.
- Paper-detail rules keep the tab controls scrollable, media frames responsive, and review/citation sections readable in both theme palettes.
- Panel docket rules distinguish assigned organization tags, positive versus unresolved peer consensus, and compact rubric controls in both themes.
- Composer rules keep the toolbar sticky on larger screens, make write/preview states explicit, and frame problem/proof blocks while retaining the existing centered 816px sheet.
- Print rules remove navigation and editing chrome, show the generated title/abstract/Markdown preview, and flatten `.docs-paper-sheet` for a clean manuscript print/export.
- The theme responds to the existing `data-theme="dark"` attribute; JavaScript/localStorage theme persistence belongs to the client script and EJS head partial, not this CSS file.

#### Governance/Guardrail Verification

- This file contains presentation rules only: no scripts, database access, server validation, or identity handling.
- It uses CSS variables and Bulma overrides only; it introduces no Tailwind classes or frontend framework.
- Statuses retain distinct semantic class names and text remains necessary in markup; color is not the sole status indicator.
- Focus-visible outlines use a theme-aware color for keyboard navigation.
- Fonts are declared as families and require the EJS head to load the corresponding web-font resources; system fallbacks remain available.
- The stylesheet includes balanced rule blocks and the requested dark-theme, mobile, and print selectors.
- Hidden editor/preview/image states have explicit CSS because Bulma component display rules can override the browser's default `[hidden]` styling.

## Prompt 2.2 — Master Mobile-Ready EJS Partials

### `views/partials/head.ejs`

#### Line Range & Signature

| Lines | Template block |
|---|---|
| 1–5 | Shared document metadata, required viewport, theme color, and escaped page/archive title |
| 7–21 | Immediate theme bootstrap — reads `localStorage` and sets `data-theme` before stylesheet paint |
| 23–26 | Google Fonts preconnects and Merriweather/Inter/JetBrains Mono stylesheet |
| 28–30 | Bulma base CSS followed by `/css/empire-theme.css` overrides |
| 32–55 | KaTeX CSS, deferred runtime/auto-render scripts, delimiter configuration, and shared render guard |

#### Purpose & Data Flow

- EJS locals supply `archiveName` for the default page title. `pageTitle` may override it when a view sets one.
- The early theme script accepts only `light` or `dark`; unavailable local storage is logged and falls back to light mode.
- Bulma loads before the custom theme, preserving the intended framework/override order.
- KaTeX auto-render runs after document parsing for `$$...$$` display math and `$...$` inline math; a missing renderer is reported in the browser console.
- `data-math-render-attempted` prevents the head initializer and `app-client.js` from rendering the same page twice.

#### Governance/Guardrail Verification

- The partial contains no request validation or database operations.
- Dynamic page title content uses escaped EJS output.
- Only the requested style/script resources are referenced; no frontend framework or schema library is added.

### `views/partials/navbar.ejs`

#### Line Range & Signature

| Lines | Template block |
|---|---|
| 1–15 | Bulma navbar brand, inline column/laurel SVG emblem, and `archiveName` |
| 17–29 | Mobile `.navbar-burger`, required ARIA attributes, keyboard focus, and its three bars |
| 31–44 | Archive, academic, Olympiad, forum, upload, and conditional panel links |
| 46–72 | Theme toggle and session-dependent scholar/sign-in/register/sign-out controls |
| 75–99 | Vanilla JS burger listener — toggles Bulma active classes and `aria-expanded` |

#### Purpose & Data Flow

- `archiveName` and `currentUser` come from the global `res.locals` middleware in `app.js`.
- The panel docket appears only when `currentUser.role === 'panel_member'`; profile and sign-out controls appear only for a signed-in user.
- The burger listener resolves `data-target="mainNavbar"`, toggles the menu and button `.is-active` classes, and synchronizes its accessible expanded state.
- The burger also supports Enter and Space keyboard activation, matching its button role.
- The inline SVG is the La Codex Agham column/laurel emblem and its accessible title follows the `archiveName` local.

#### Governance/Guardrail Verification

- EJS escapes archive/user text in HTML output; the username is URL-encoded for the profile path.
- Panel visibility is a presentation condition only; `/panel` authorization remains a server-side route/controller responsibility.
- The client listener changes DOM state only and does not grant authorization or mutate server data.

### `views/partials/footer.ejs`

#### Line Range & Signature

| Lines | Template block |
|---|---|
| 1–9 | Responsive Bulma footer columns and `institutionName` identity |
| 11–21 | Maker-category point weights, verified-proofreader points, and qualification award gate |
| 23–29 | Panel qualification and revision-suspension explanation |
| 31–36 | Archive/institution closing line and deferred `/js/app-client.js` import |

#### Purpose & Data Flow

- `institutionName` and `archiveName` are rendered from global EJS locals.
- The legend communicates 15/25/10 potential maker points, 2 verified-proofreader points, the panel rubric/peer consensus gate, and revision effects.
- Bulma columns stack the institutional, points, and qualification sections on mobile screens.
- `app-client.js` is loaded deferred so shared theme and DOM bindings execute after parsing.

#### Governance/Guardrail Verification

- The footer describes points as qualification-dependent and distinguishes maker points from proofreader points.
- It does not award points or decide qualification; those actions remain server-side governance responsibilities.
- No identifying user data or client-side authorization is exposed through this partial.

## Prompt 3.1 — Shared Vanilla JavaScript

### `public/js/app-client.js`

#### Line Range & Signature

| Lines | Function / signature |
|---|---|
| 1–4 | Strict-mode IIFE — scopes shared client behavior |
| 6–26 | `setTheme(theme, persist)` — applies theme, updates toggle state, and optionally saves preference |
| 29–42 | `initializeThemeToggle()` — binds `#theme-toggle` when present |
| 45–52 | `getTabPanelId(tab)` — resolves a tab target id from `data-tab-target` |
| 55–90 | `activateTab(activeTab, tabGroup)` — shows the matching `.tab-panel` and synchronizes ARIA state |
| 93–143 | `initializeTabs()` — groups tabs, binds click/keyboard navigation, and applies initial selection |
| 146–165 | `renderPageMath()` — runs KaTeX auto-render once using the shared document guard |
| 168–181 | `getCitationText(button)` — reads citation text from the configured target element |
| 184–202 | `getCopyFeedback(button)` — reuses or creates a polite live status element |
| 205–233 | `copyCitation(button)` — copies a citation and reports success or failure |
| 236–243 | `initializeCitationCopy()` — binds `[data-copy-citation]` controls |
| 246–251 | `initializeAppClient()` — initializes theme, tabs, citations, and math |
| 253–258 | DOM-ready gate — runs immediately after parsing or waits once for `DOMContentLoaded` |

#### Purpose & Data Flow

- The deferred `/js/app-client.js` import from `footer.ejs` initializes shared browser behavior after page markup exists.
- Theme clicks switch `document.documentElement[data-theme]`, update `aria-pressed` and the button label, and persist the selected `light`/`dark` value in `localStorage`.
- Paper-detail tabs use `data-tab-target` values matching `.tab-panel` ids (with or without a leading `#`). They expose tab/panel ARIA relationships, hide inactive panels, and support arrow, Home, and End keyboard navigation. This generic mechanism supports Manuscript & Media, Community Peer Reviews, Panel Rubric & Evaluation, and Citations & Downloads.
- Citation controls use `data-copy-citation` for the label and `data-citation-target` for the citation element id. Copy feedback is placed in a `role="status"`/`aria-live="polite"` element.
- Math rendering uses the same inline `$...$` and display `$$...$$` delimiters as `head.ejs`; the document-level guard avoids duplicate initial rendering.

#### Governance/Guardrail Verification

- This file performs DOM updates only; it does not access SQLite, award points, change review status, or grant authorization.
- Citation content and feedback use `textContent`, avoiding HTML interpretation of citation text.
- Missing tab targets, unavailable clipboard access, failed clipboard writes, unavailable theme storage, and unavailable KaTeX are reported explicitly.
- Browser verification exercised theme toggling/persistence, panel visibility and ARIA selection, BibTeX copy feedback, and one-time math-render invocation.

## Prompt 3.2 — Google Docs-Style Reviewer Composer

### `views/compose.ejs`

#### Line Range & Signature

| Lines | Template block |
|---|---|
| 1–19 | HTML document, shared head/navbar, and composer introduction |
| 21–71 | Multipart form and canonical track, discipline, and category controls |
| 73–103 | Centered paper-sheet heading, title/abstract inputs, and print-only mirrors |
| 105–115 | Markdown formatting toolbar for headings, emphasis, lists, math, and problem/proof boxes |
| 118–151 | Write/Live Preview controls, print button, manuscript textarea, and rendered-preview target |
| 153–203 | Document/media/thumbnail inputs, file-size guidance, image-preview target, and anonymous-upload explanation |
| 205–218 | Review submission action, page editor script, shared footer, and document close |

#### Purpose & Data Flow

- The page renders shared archive navigation and theme assets, then uses `academicSubjects`, `olympiads`, and `materialCategories` locals supplied by `app.js` for track/category selectors.
- The form posts `title`, `abstract`, `track`, `discipline`, `category`, `body_markdown`, and `is_anonymous`, matching `validatePaperDeposit`. Its `document_file`, `media_file`, and `thumbnail_file` fields are parsed and stored by the papers router.
- The composer keeps Markdown as the submitted manuscript source while exposing a separate preview target. Its print-only title and abstract mirrors are populated from the editor by `/js/editor.js`.
- The anonymous-upload explanation distinguishes public masking from private account linkage and makes clear that points/titles are contingent on qualification.

#### Governance/Guardrail Verification

- Track, discipline, and category options are emitted from canonical server locals; browser logic only filters which track's options are visible.
- The form contains no client-authored point award or qualification status. Qualification remains a server/panel governance decision.
- EJS dynamic text and option values use escaped `<%=` output. The template does not embed user manuscript content as raw HTML.
- The `/papers` POST target requires a signed-in session and passes through Multer and manual metadata validation before the controller writes the row.

### `public/js/editor.js`

#### Line Range & Signature

| Lines | Function / signature |
|---|---|
| 1–4 | Strict-mode IIFE — scopes page-specific composer behavior |
| 6–20 | `initializeEditor()` — resolves composer controls and returns when the template is absent |
| 22–60 | `appendInlineMarkdown(parent, text)` — creates safe text and basic inline Markdown nodes |
| 62–179 | `renderMarkdown(markdown, target)` — renders headings, paragraphs, lists, blockquotes, code, math, and problem/proof blocks using DOM nodes |
| 181–204 | `refreshPreview()` — refreshes preview, KaTeX output, and word count |
| 206–216 | `refreshPrintMetadata()` — synchronizes print-only title, abstract, and taxonomy labels |
| 218–228 | `updateDisciplineOptions()` — enables only the academic/Olympiad option group selected by the user |
| 230–272 | `wrapSelection`, `prefixSelectedLines`, and `insertLabeledBox` — apply toolbar formatting to the Markdown textarea |
| 274–300 | `initializeFormattingToolbar()` — binds heading, emphasis, list, math, problem, and proof actions |
| 302–320 | `initializeModeControls()` — switches between source and rendered preview with pressed-state feedback |
| 322–381 | `initializeFileFeedback()` — reports selected filenames and manages optional thumbnail object URLs |
| 383–395 | `initializePrintButton()` — refreshes preview/metadata and invokes `window.print()` |
| 397–414 | `initializeComposer()` — binds metadata/editor events and initializes page controls |
| 416–422 | DOM-ready gate — runs once after composer markup is available |

#### Purpose & Data Flow

- `/js/editor.js` is loaded only by `compose.ejs`; it leaves the shared `/js/app-client.js` theme/navbar/citation behavior unchanged.
- Formatting buttons insert Markdown into `#paper-body`, which remains the submitted `body_markdown` source. The Write/Live Preview buttons switch visibility without replacing that source.
- Preview rendering uses `createElement`, `createTextNode`, and `textContent`, never `innerHTML`, so pasted HTML is displayed as text instead of becoming active markup. KaTeX typesets supported `$...$` and `$$...$$` expressions when available.
- The track selector enables canonical options from the matching EJS `<optgroup>`. File selectors expose names/status and the thumbnail selector previews JPG/PNG/WebP through a revocable object URL.
- Compile / Print PDF synchronizes metadata and preview before calling the browser print dialog; print CSS supplies the clean sheet layout.

#### Governance/Guardrail Verification

- No React, Vue, external Markdown parser, or additional runtime dependency is used.
- Client-side taxonomy filtering and `accept` attributes are usability aids only; the server validates taxonomy values and file extension/MIME pairs.
- Anonymity is posted as a form choice, not used to erase the author's private identity; qualification and point/title calculations remain outside this script.
- Missing composer controls safely skip initialization; missing KaTeX is reported when math is present, and no success-shaped rendering fallback is provided.
- Browser verification covered academic/Olympiad option switching, Markdown preview and KaTeX, proof-box output, HTML-as-text safety, toolbar math insertion, print CSS visibility, and the print-button call.

## Prompt 4.1 — Reviewer Upload, Peer Review, and Revision Lifecycle

### `routes/papers.js`

#### Line Range & Signature

| Lines | Route / middleware block |
|---|---|
| 1–12 | Imports Multer, manual validators, and paper controller |
| 14–44 | Allowed document/media/thumbnail MIME-extension pairs and 4 MiB request cap |
| 47–69 | `multer.memoryStorage()` and field, size, count, and type limits |
| 72–104 | `acceptPaperFiles(req, res, next)` — accepts known fields, enforces aggregate size, and reports upload errors |
| 107–115 | `requireAuthenticatedUser(req, res, next)` — requires an integer user id in the session |
| 118–141 | GET `/compose`, POST `/papers`, GET `/papers/:id`, peer-review POST, and revision POST |
| 143 | Router export |

#### Purpose & Data Flow

- The router is mounted before the remaining route placeholders by `app.js`; it handles the public compose/detail views and all three write endpoints.
- Multer holds accepted file buffers in memory; no upload directories are created or written. It accepts only the expected fields and configured extension/MIME combinations and caps both each file and the combined files at 4 MiB to fit serverless request limits.
- Authentication runs before multipart parsing for deposits and revisions. Manual validators run after Multer populates `req.body`; rejected metadata never reaches Blob storage.
- Deposit/revision forms use `multipart/form-data`; peer reviews use the normal URL-encoded form parser from `app.js`.

#### Governance/Guardrail Verification

- The controller generates opaque Blob object names from a UUID and the allow-listed extension; the client filename is never used as a storage path.
- The request field, extension, MIME type, file count, part count, and size are constrained before the controller receives files.
- Only authentication is route-wide; author ownership is checked against the database in the revision controller, including for anonymous papers.
- Uploading does not itself qualify a paper or award points.

### `controllers/paperController.js`

#### Line Range & Signature

| Lines | Function / signature |
|---|---|
| 1–11 | Crypto, path, Vercel Blob, standing-engine, and anonymity imports |
| 14–22 | `discardUploadedBlobs(blobUrls)` — removes new Blob objects after a failed save |
| 25–46 | `removeStoredBlob(blobUrl)` — deletes replaced URLs only from the public Vercel Blob host |
| 49–55 | `getDatabase(req)` — resolves the shared async libSQL connection |
| 58–65 | `readPaperId(req, res)` — validates route IDs |
| 68–89 | `getUploadReference(req, fieldName, directory, uploadedBlobUrls)` — uploads a memory buffer with `put()` and returns its public URL |
| 92–94 | `hasUploadedFile(req, fieldName)` — detects buffers before upload |
| 97–108 | `buildCitations(paper)` — creates BibTeX/APA from public attribution |
| 111–113 | `showCompose(req, res)` — renders the deposit form |
| 116–176 | `createPaper(req, res, next)` — uploads file buffers, saves returned Blob URLs, then inserts the pending paper |
| 179–285 | `showPaper(req, res, next)` — loads metadata/reviews/evaluations and sanitizes anonymous records before rendering |
| 288–373 | `submitPeerReview(req, res, next)` — writes one review per user/paper, applies peer thresholds, and recalculates standing inside the write transaction |
| 376–475 | `revisePaper(req, res, next)` — enforces author/status checks, uploads replacements, updates URLs, and resets review status |
| 478–485 | Exported controller handlers |

#### Purpose & Data Flow

- Every database operation uses asynchronous parameterized `db.execute({ sql, args })` calls. `put(filename, file.buffer, { access: 'public' })` uploads each supplied document/media/thumbnail; the returned `url` is stored directly in the corresponding paper path column. Deposit inserts `review_status = 'pending_panel'` and links `author_id` privately.
- Peer-review creation rejects the paper author and duplicate reviewers. A libSQL write transaction counts verdicts and marks `needs_revision` when requests are at least two or exceed positive verdicts.
- Revisions require the exact original `author_id` and `needs_revision` state. A revised manuscript or document/media file is required; the update increments `revision_count`, clears panel notes, and returns status to `pending_panel`.
- Public paper and review queries select `CASE`-masked author labels and omit usernames for anonymous users. `showPaper` computes ownership before passing records through `sanitizePublicAuthor`, so the view receives no private author IDs for anonymous records.
- Replaced Blob objects are deleted only after new database references are saved; newly created Blob objects are deleted if a later upload or database write fails. Database and Blob failures call `next(error)` and use the central Express error handler.

#### Governance/Guardrail Verification

- Peer-review rubric/verdict values are validated before persistence. No client-supplied status, author id, point value, or qualification field is trusted.
- Anonymous uploads/reviews preserve the private foreign-key identity while their public display name is the generated alias.
- This controller does not calculate points directly; it invokes the async shared standing engine on the active transaction when peer consensus suspends a previously qualified paper.
- BibTeX/APA and user-authored text are rendered through escaped EJS output. The controller does not emit user Markdown as HTML.
- The schema permits one peer review per user per paper; duplicate review attempts return HTTP 409.

### `views/paper-detail.ejs`

#### Line Range & Signature

| Lines | Template block |
|---|---|
| 1–72 | Shared page layout, Empire header, track/category seals, and review-state banners |
| 74–98 | Four accessible tab triggers for manuscript, peer reviews, panel evaluation, and citations |
| 100–150 | Manuscript/abstract, thumbnail, PDF/video/audio players, and escaped Markdown source |
| 152–223 | Peer-review form, scores/feedback/anonymity, and masked review list |
| 224–248 | Panel rubric and evaluation history |
| 249–280 | Downloads and copyable BibTeX/APA citations |
| 281–320 | Author-only revision drawer and multipart revised-version form |
| 321–323 | Shared footer and document close |

#### Purpose & Data Flow

- The view displays paper metadata and the controller-computed public attribution. It never outputs an anonymous author's username.
- Tab buttons target matching `.tab-panel` IDs; shared `app-client.js` applies ARIA tab behavior and citation-copy feedback.
- The `needs_revision` banner distinguishes peer-requested revisions from panel requests. Only `canRevise`, computed by comparing the private session id to `paper.author_id`, reveals the re-upload drawer.
- Blob URLs are used directly for thumbnails, PDF embeds, audio/video sources, and download links. Legacy local relative paths continue to resolve through `/uploads/` during development.

#### Governance/Guardrail Verification

- All dynamic text and URLs use escaped EJS output; user manuscript, feedback, and panel remarks are displayed as text, not raw HTML.
- The peer-review form is unavailable to anonymous visitors and paper authors; route/controller checks repeat those restrictions server-side.
- The re-upload form appears only to the original author while status is `needs_revision`; server checks enforce ownership and state independently.
- Status banners contain explicit text as well as color, and tabs support the existing accessible client-side controls.

#### Lifecycle Verification

- An isolated seeded-SQLite integration check exercised multipart anonymous deposit, pending-panel insertion, public alias masking, positive/revision peer-review counts, author and duplicate-review restrictions, author-only revision, and revision-count/status reset.
- JavaScript syntax and EJS rendering checks passed; `npm install` completed with zero reported package vulnerabilities.

## Prompt 5.1 — Panel Committee Qualification and Dual-Ladder Standing

### `utils/pointsEngine.js`

#### Line Range & Signature

| Lines | Function / signature |
|---|---|
| 1–6 | Canonical category weights and fixed proofreader award |
| 8–119 | `recalculateUserStanding(db, userId, activeTransaction)` — asynchronously recomputes both point totals/titles, using an existing transaction when supplied |
| 121–124 | `module.exports` — exports the recalculation function |

#### Purpose & Data Flow

- Maker points are recomputed by counting the user's `qualified` papers by category and applying the canonical 15/25/10 weights from `MATERIAL_CATEGORIES`.
- Proofreader points are recomputed as two points for every peer review with `is_helpful_verified = 1`.
- The highest eligible maker and proofreader thresholds are selected separately from `titles_catalog`; absent thresholds store a `NULL` current title.
- Parameterized `db.execute({ sql, args })` queries derive both ladders from persisted source rows. The engine owns a write transaction by default or participates in its caller's active transaction, then returns recalculated totals/titles; repeating it is idempotent.

#### Governance/Guardrail Verification

- All source queries and updates are asynchronous parameterized libSQL calls with bound user IDs.
- Invalid database handles and user IDs throw; a missing user or unknown qualified category also fails explicitly.
- Point totals derive from persisted qualification/review rows, not request-provided values. No new points are granted for pending or revision-requested papers.

### `routes/panel.js`

#### Line Range & Signature

| Lines | Route / middleware |
|---|---|
| 1–6 | Express, manual validator, and panel controller imports |
| 8–10 | Router-wide committee authorization |
| 12–18 | `GET /panel` docket and validated `POST /panel/papers/:id/evaluation` |
| 20–21 | Router export |

#### Purpose & Data Flow

- The router applies the panel-member gate before rendering or evaluating any panel route.
- Evaluation requests use the existing manual validator before entering the controller; no client-supplied status or points are accepted.
- The `/auth` routes populate `req.session.user`; panel access still requires a persisted `panel_member` role and a successful database role check.

#### Governance/Guardrail Verification

- Access requires `req.session.user.role === 'panel_member'`, a positive session ID, and a persisted database account that still has the panel-member role.
- The controller also verifies its route-populated panel identity before executing handlers.

### `controllers/panelController.js`

#### Line Range & Signature

| Lines | Function / signature |
|---|---|
| 1–14 | Async standing-engine import and supported committee tags |
| 17–23 | `getDatabase(req)` — resolves the shared libSQL connection |
| 26–35 | `getAllowedOrgTags(orgTags)` — filters persisted tags against supported committee groups |
| 37–64 | `requirePanelMember(req, res, next)` — validates session and persisted role, then loads assigned tags |
| 67–77 | `getControllerPanelMember(req, res)` — repeats the controller-level authorization check |
| 80–135 | `showDocket(req, res, next)` — asynchronously loads pending papers, masked attribution, rubric state, and consensus counts |
| 138–277 | `submitEvaluation(req, res, next)` — validates state, organization membership, rubric/consensus gates, and transactionally saves status/evaluation/standing |
| 280–287 | Exports route middleware, handlers, and supported organization tags |

#### Purpose & Data Flow

- The docket lists only `pending_panel` papers, masks anonymous authors, shows assigned committee tags, and summarizes positive/revision peer-review counts.
- Committee organization choices are restricted to the member's stored, allow-listed `org_tags`; unsupported or unassigned tags are rejected.
- A `qualified` decision requires a rubric average of at least 4.0, at least one positive peer review, more positive than revision-requesting reviews, and fewer than two revision requests.
- `needs_revision` decisions require remarks but do not require positive consensus. Either accepted decision updates the paper and upserts that panelist's rubric evaluation.
- Qualification status, evaluation history, and the author's recalculated standing commit in one asynchronous libSQL write transaction. A paper that leaves `pending_panel` cannot be evaluated again until its workflow returns to that state.

#### Governance/Guardrail Verification

- Session role checks are repeated against the database so a stale/forged `panel_member` session cannot reach committee operations.
- Anonymous author labels are selected with `CASE`; the docket query does not expose private author IDs/usernames.
- All dynamic SQL values are passed through `args`. Rubric bounds and decision values are manually validated before the controller; average, review consensus, paper state, and assigned-tag membership are checked server-side.
- The `panel_evaluations` uniqueness constraint is handled with a parameterized upsert for a panelist's existing evaluation.
- Database/network errors are forwarded with `next(error)` to the central Express error handler.
- Browser sliders update only their adjacent visible outputs; the server remains authoritative for every score and qualification gate.

### `views/panel-docket.ejs`

#### Line Range & Signature

| Lines | Template block |
|---|---|
| 1–10 | Shared document head and navbar |
| 12–39 | Empire committee heading, supported/assigned org tags, and save confirmation |
| 42–70 | Pending paper cards, archive metadata, masked author, and category/discipline seals |
| 72–86 | Peer-review consensus counts and explicit qualification availability state |
| 88–182 | Organization selection, three rubric sliders, decision, remarks, and submission form |
| 184–185 | Shared footer |
| 188–207 | Slider-to-output DOM binding |
| 208–209 | Document close |

#### Purpose & Data Flow

- EJS receives only controller-selected pending papers and privacy-masked author display names.
- Every supported committee group is displayed, with the member's assigned tags emphasized; the evaluation selector contains only assigned tags.
- Each card shows community consensus and three 1–5 rubric sliders for rigor, clarity, and originality. A revision request is the safe default.
- The inline DOM binding updates each `<output>` beside its slider; server validation and controller checks independently revalidate the submitted values and qualification requirements.

#### Governance/Guardrail Verification

- EJS dynamic text and attributes use escaped output. Anonymous papers display their public alias rather than a username.
- The form is omitted for panel accounts with no assigned supported organization tags.
- Qualification criteria are shown as text, and consensus/status indicators include words rather than relying only on color.
- Inline EJS comments explain the data/display blocks, and inline JavaScript comments document the score-output DOM binding.

### Qualification and Standing Verification

- A seeded-SQLite HTTP integration check confirmed ordinary scholars and sessions with a forged panel role receive 403, while a persisted panel member can render and submit the docket.
- The integration check qualified a seeded paper only after a passing rubric and positive peer consensus, verified 40 maker points/`Archival Fellow` plus two proofreader points, and confirmed repeated recalculation is idempotent.
- It also confirmed that no-review qualification is rejected, a below-threshold rubric cannot qualify, a revision request is accepted with remarks, and peer-triggered revision revokes previously qualified maker points.
- JavaScript syntax checks and panel-docket EJS rendering passed; the rendered page contains all six supported organization tags and the expected sliders/consensus UI.
- Browser verification confirmed the docket renders with assigned-tag choices, and moving a rubric slider updates its associated visible score output.

## Prompt 4.3 — Search-First Homepage and Discipline Forum

### `controllers/homeController.js`

#### Line Range & Signature

| Lines | Constant / signature |
|---|---|
| 1–16 | Canonical taxonomy imports, filter definitions, and academic-discipline placeholders |
| 19–21 | `escapeLikeTerm(term)` — escapes `LIKE` wildcard characters |
| 24–59 | `readHomeFilters(req, res)` — validates filter, query length, and canonical discipline |
| 62–176 | `showHome(req, res, next)` — executes async search queries, classifies, merges, and renders the live feed |
| 179–181 | `module.exports` — exports the homepage handler |

#### Purpose & Data Flow

- `readHomeFilters` accepts the supported all/academic/Olympiad/needs-review filters and limits search input to 200 characters. Unknown disciplines return HTTP 400 rather than entering the query.
- `showHome` uses asynchronous parameterized `db.execute({ sql, args })` queries for papers and (except for needs-review-only) active threads. Escaped `LIKE` patterns preserve literal search behavior.
- `showHome` obtains the shared libSQL connection, assigns category labels and awarded/potential maker points, merges/sorts both result sets newest-first, and renders `views/index.ejs`.
- Paper and thread queries choose public author attribution in SQL; anonymous records expose their alias rather than a username. Only canonical taxonomy choices are used to classify threads.

#### Governance/Guardrail Verification

- The homepage is server-rendered with EJS and uses parameterized libSQL queries; no client-side framework or schema-validation library is introduced.
- Pending papers show potential points only; maker points are displayed as awarded only for qualified deposits.
- Invalid filters, oversized terms, and invalid disciplines return HTTP 400. Async query errors are forwarded to Express error handling.

### `controllers/forumController.js`

#### Line Range & Signature

| Lines | Constant / signature |
|---|---|
| 1–11 | Canonical discipline imports, alias/anonymizer helpers, and query placeholders |
| 14–17 | `escapeLikeTerm(term)` — escapes search wildcard characters |
| 19–48 | `readForumFilters(req, res)` — validates forum search and canonical discipline |
| 51–57 | `getDatabase(req)` — resolves the shared asynchronous libSQL connection |
| 60–66 | `requireAuthenticatedUser(req, res, next)` — guards contributions using the session user |
| 69–82 | `readRouteId(req, res, fieldName)` — validates positive safe integer route IDs |
| 85–136 | `showForum(req, res, next)` — asynchronously renders categorized boards and matching threads |
| 139–162 | `createThread(req, res, next)` — saves validated text-only threads and private authorship |
| 165–224 | `showThread(req, res, next)` — checks owner permission, then sanitizes anonymous thread/comment records |
| 227–262 | `createComment(req, res, next)` — saves replies with private authorship and optional anonymity |
| 265–324 | `markVerifiedSolution(req, res, next)` — transactionally verifies one solution for the thread author |
| 327–334 | `module.exports` — exports handlers and authentication middleware |

#### Purpose & Data Flow

- Directory requests are manually validated and use asynchronous parameterized SQL with exact discipline matching and literal text-search semantics. The EJS view receives canonical taxonomies from `res.locals`.
- Thread and comment writes use the authenticated session's `user.id`; the request body cannot choose an author ID. Anonymous aliases are generated server-side while the real author IDs remain available for moderation and ownership.
- Thread and comment reads select a masked public author name and omit public usernames for anonymous content. `showThread` computes solution-marking permission from the private owner ID first, then sanitizes anonymous records before passing them to EJS.
- Solution marking runs in one libSQL write transaction: it checks thread ownership and comment membership, clears any prior verified solution, marks the selected comment, and sets the thread's solved flag.
- `createAnonymousAlias()` in `utils/anonymous.js` (lines 1–14) generates the shared `Anonymous Scholar #XXXX` display format using a cryptographically generated four-digit value; it does not store or expose private identity.

#### Governance/Guardrail Verification

- Contributions require a valid session user. The thread author alone can mark a verified solution, and the controller repeats ownership checks even though the UI hides the action from other users.
- Thread and comment targets are validated before database access; discipline values must match the academic or Olympiad taxonomy.
- Request values are supplied through `args`; async database/transaction errors are forwarded to the central Express error handler.
- Forum content is standalone and has no upload fields; the existing schema links comments directly to threads without claiming nested-reply support.

### `routes/forum.js`

#### Line Range & Signature

| Lines | Route / signature |
|---|---|
| 1–7 | Imports Express, manual thread/comment validation, and controller handlers |
| 9–16 | `GET /` and authenticated, validated `POST /` for the board and thread creation |
| 17–23 | `GET /:id` and authenticated, validated `POST /:id/comments` |
| 24–29 | Authenticated `POST /:id/comments/:commentId/verify-solution` |
| 31 | `module.exports` — exports the router |

#### Purpose & Data Flow

- Public reads are separated from authenticated contribution actions. POST routes pass through the session-user guard and `validateThreadOrComment` before controller writes.
- The route module contains no SQL; parameterized database work and resource-ownership checks stay in the controller.

#### Governance/Guardrail Verification

- Route order preserves the static board path before the parameterized thread path.
- Authentication, manual validation, and transactional authorization checks are applied at their respective layers; route-level guards are not treated as a substitute for controller ownership checks.

### `views/index.ejs`, `views/forum.ejs`, and `views/thread-detail.ejs`

#### Line Range & Signature

| File / lines | Template responsibility |
|---|---|
| `views/index.ejs` 1–165 | Search-first archive form, canonical filter pills, and mixed paper/thread live stream |
| `views/forum.ejs` 1–216 | Academic/Olympiad directory grids, authenticated text-only thread form, and searchable thread list |
| `views/thread-detail.ejs` 1–117 | Standalone problem, discussion replies, anonymity labels, and author-only solution control |

#### Purpose & Data Flow

- Each page includes the shared head, navbar, and footer partials, preserving the site-wide theme, navigation, KaTeX, and governance legend.
- The homepage submits search filters through GET and renders one stream containing paper metadata/thumbnails and open problem threads. Its point label distinguishes awarded points from points pending qualification.
- The forum template loops over both canonical taxonomies and offers a no-upload problem form only to a signed-in scholar. The detail template shows chronological replies and conditionally renders the solution action based on the controller-provided ownership boolean.

#### Governance/Guardrail Verification

- Dynamic user-controlled text is emitted with escaped EJS output. Anonymous names come from controller-selected public attribution, not from exposing private author IDs.
- Templates do not implement validation or authorization; forms are backed by manual middleware and controller checks.
- LaTeX remains plain text in the HTML and is rendered by the existing KaTeX auto-render setup; user-authored text is never emitted as unescaped HTML.

### `public/css/empire-theme.css`

#### Line Range & Signature

| Lines | Styling responsibility |
|---|---|
| 695–1044 | Search, hybrid feed, discipline-board grids, thread cards, and discussion presentation |
| 1158–1251 | Mobile layout adjustments for search controls, board grids, feed cards, and thread cards |

#### Purpose & Data Flow

- Homepage and forum selectors extend the existing Empire theme with symmetrical headers, bordered archive cards, responsive board directories, status labels, and readable problem/discussion text.
- The mobile media query collapses multi-column search and content layouts at the existing 768px breakpoint.

#### Governance/Guardrail Verification

- These selectors use the existing CSS variables and Bulma-based styling; they add no framework or runtime dependency.
- Responsive layouts preserve the semantic order of search, taxonomy directories, feed items, and discussion controls.

### Integration Changes

#### Line Range & Signature

| File / lines | Integration |
|---|---|
| `app.js` 13–18 | Imports the feature routers and homepage controller |
| `app.js` 110–115 | Mounts the functional homepage, paper, panel, forum, auth, and profile routes |
| `controllers/paperController.js` 8, 148, 318 | Imports and reuses `createAnonymousAlias()` for anonymous paper deposits and reviews |
| `controllers/forumController.js` 8, 155, 255 | Reuses the same alias generator for anonymous threads and comments |

#### Purpose & Data Flow

- `app.js` routes `/` to `homeController.showHome` and mounts `forumRouter` at `/forum`; global locals and the asynchronous libSQL client are shared controller inputs.
- Paper deposits and revisions now use the same anonymous-alias generator as threads and comments, keeping the public alias format consistent.

#### Governance/Guardrail Verification

- The forum is mounted before the remaining placeholder routes, so those placeholders do not intercept forum requests.
- Anonymous uploads retain their existing private author linkage; only the shared public alias generation changed.

### Homepage and Forum Verification

- A seeded-SQLite HTTP integration test confirmed the homepage renders seeded papers and active threads, academic and needs-review filters behave as expected, and unsupported disciplines return HTTP 400.
- The same test rendered all academic and Olympiad directory entries, created an anonymous LaTeX thread and anonymous reply, and verified escaped HTML and masked public attribution.
- It confirmed that only the thread author can mark a reply as a verified solution, the operation sets both the comment verification and thread solved state, and an unauthorized attempt returns HTTP 403.
- The integration test used a temporary database and removed it after completion.

## Prompt 5.1 (Auth) — Session Authentication and Scholarly Anonymity Guard

### `utils/anonymizer.js`

#### Line Range & Signature

| Lines | Function / signature |
|---|---|
| 1–5 | Imports the shared cryptographic alias implementation |
| 8–10 | `generateAnonAlias()` — returns the established `Anonymous Scholar #XXXX` format |
| 14–29 | `sanitizePublicAuthor(record)` — clones a record and removes private identity keys when `is_anonymous === 1` |
| 31–34 | `module.exports` — exports alias generation and public-record sanitization |

#### Purpose & Data Flow

- Alias generation delegates to `utils/anonymous.js`, keeping one cryptographic source for the public label format.
- The sanitizer leaves non-anonymous records unchanged by value and returns a shallow copy. For anonymous records it removes `author_id`, `reviewer_id`, `username`, and `display_name`, while preserving the alias and other public content.
- Paper and peer-review records pass through the sanitizer in `paperController.showPaper`; thread and comment records pass through it in `forumController.showThread`.

#### Governance/Guardrail Verification

- Sanitization does not mutate database result objects, and checks the numeric database flag `is_anonymous === 1`.
- Owner permissions are computed from the unsanitized private ID before the public record is sent to EJS.

### `controllers/authController.js`

#### Line Range & Signature

| Lines | Function / signature |
|---|---|
| 1–17 | Node crypto import, allow-listed org tags, and password-hash size |
| 19–22 | `isFormObject(body)` — guards manual form validation against non-object input |
| 24–52 | `validateLoginInput(body)` — manually validates account identifier and password |
| 54–148 | `validateRegistrationInput(body)` — validates profile fields, batch year, optional affiliation/tags, and password confirmation |
| 151–156 | `hashPassword(password)` — stores a random-salt Node `scryptSync` hash |
| 158–172 | `verifyPassword(password, passwordHash)` — checks stored hash format and compares derived keys with `timingSafeEqual` |
| 176–182 | `getDatabase(req)` — resolves the shared asynchronous libSQL connection |
| 185–192 | `renderAuthPage(res, mode, values, errors, statusCode)` — renders login/register validation state |
| 195–211 | `establishSession(req, res, user)` — asynchronously regenerates and saves the authenticated session |
| 213–216 | `showLogin(req, res)` — renders the login form |
| 218–251 | `login(req, res, next)` — queries username/email and verifies the password hash |
| 254–263 | `showRegister(req, res)` — renders registration with supported organization choices |
| 266–347 | `register(req, res, next)` — validates, checks uniqueness transactionally, and creates a scholar account |
| 350–358 | `clearSessionCookie(res)` — expires the configured cookie using matching attributes |
| 360–375 | `logout(req, res, next)` — asynchronously destroys the session and redirects |
| 378–386 | `module.exports` — exports only public route handlers |

#### Purpose & Data Flow

- Login accepts username or email and queries users with parameterized, case-insensitive libSQL. Invalid credentials receive one generic message; nullable seed-account hashes cannot authenticate.
- Registration stores normalized usernames/emails, numeric `batch_year`, optional affiliation, and allow-listed comma-separated `org_tags`. A parameterized insert hard-codes `role = 'scholar'`; submitted role fields are ignored.
- Each password receives an independent random salt. The stored form is `scrypt$<salt-hex>$<derived-key-hex>`; login validates its shape, derives a same-length key, then uses a constant-time comparison.
- Successful login and registration regenerate the session ID before adding only `{ id, username, display_name, role }` to `req.session.user`. Logout destroys server-side session state and clears `archive.sid`.

#### Governance/Guardrail Verification

- All form validation is manual `if/else` logic with explicit length, format, range, and allow-list checks. No external validation package is used.
- User SQL uses `db.execute({ sql, args })`. Username/email uniqueness is checked inside a write transaction, and unique conflicts return the duplicate-registration response.
- Registration cannot select `panel_member`; optional organization tags are descriptive and do not grant panel access. Existing panel authorization still checks persisted role.
- Database and session errors are forwarded with `next(error)` to the central Express error handler.

### `routes/auth.js`

#### Line Range & Signature

| Lines | Route / signature |
|---|---|
| 1–6 | Imports Express and auth controller handlers |
| 8–13 | `GET/POST /login`, `GET/POST /register`, and `POST /logout` |
| 16 | `module.exports` — exports the auth router |

#### Purpose & Data Flow

- GET routes render forms, POST routes pass submitted values to controller validation and persistence, and logout is intentionally POST-only.
- The router has no direct SQL, password logic, or role assignment.

#### Governance/Guardrail Verification

- Auth routes are mounted under `/auth`; no unrequested GET logout action is exposed.
- Validation and all database/session errors are handled by the controller using the repository's manual validation pattern.

### `views/auth.ejs`

#### Line Range & Signature

| Lines | Template block |
|---|---|
| 1–10 | Shared document head and responsive navbar |
| 12–36 | Empire heading and escaped validation errors |
| 38–55 | Username/email login form |
| 58–128 | Scholar registration form, batch year, optional affiliation/tags, and password confirmation |
| 132–136 | Shared footer and document close |

#### Purpose & Data Flow

- One SSR template uses `mode` to render login or registration. The controller supplies only safe form values, errors, and the supported org-tag list.
- Registration inputs capture display name, username, email, PSHS-MC batch year, optional affiliation, optional org tags, password, and confirmation. No role input is rendered.

#### Governance/Guardrail Verification

- Dynamic values and error messages use escaped EJS output. Passwords are never repopulated after a validation failure.
- The form's HTML constraints improve usability but do not replace server-side manual checks.
- Inline EJS comments explain the form blocks and how optional org tags relate to access governance.

### Integration Changes

#### Line Range & Signature

| File / lines | Integration |
|---|---|
| `app.js` 16 | Imports the auth router |
| `app.js` 114–120 | Mounts functional homepage, paper, panel, forum, auth, and profile routes |
| `controllers/paperController.js` 8, 160–266 | Applies public author sanitization after calculating paper ownership |
| `controllers/forumController.js` 8, 165–224 | Applies public author sanitization after calculating solution-marking permission |

#### Purpose & Data Flow

- The existing `express-session` middleware remains the session provider; auth routes populate `req.session.user`, which navbar, paper, forum, and panel authorization logic consumes.
- Public detail controllers retain raw IDs only long enough to make authorization decisions. Anonymous paper, review, thread, and comment records are then copied and stripped before rendering.

#### Governance/Guardrail Verification

- Authenticated sessions are regenerated on sign-in/registration and contain no password, email, or org-tag list.
- Anonymous ownership remains linked privately in SQLite, while EJS view locals do not contain the specified identity keys for anonymous records.

### Authentication and Anonymity Verification

- Temporary-SQLite HTTP integration tests rendered both auth pages; confirmed manual validation errors, scrypt hash storage, normalized account creation, batch-year/org-tag persistence, scholar-only role assignment, duplicate rejection, username/email login, session regeneration, and logout invalidation.
- A separate seeded-SQLite controller test confirmed anonymous paper/thread/comment locals omit private identity keys while aliases remain public and the anonymous thread author retains the solution-marking permission.
- JavaScript syntax checks and direct alias/sanitizer assertions passed. Temporary databases were removed after each test.

## Prompt 5.2 — Scholar Profile CV and Dual Title Ladders

### `controllers/profileController.js`

#### Line Range & Signature

| Lines | Function / signature |
|---|---|
| 1–12 | Taxonomy import and allow-listed panel tags |
| 15–21 | `getDatabase(req)` — resolves the shared asynchronous libSQL connection |
| 24–31 | `readUsername(req, res)` — validates profile route usernames |
| 34–42 | `getPanelOrgTags(value)` — returns only recognized panel affiliations |
| 45–65 | `buildLadder(points, storedTitle, tiers)` — builds current/next title and progress data |
| 68–75 | `addCategoryLabels(papers)` — adds canonical material labels to publication rows |
| 78–150 | `renderProfile(req, res, db, profile, options)` — asynchronously assembles public and owner-only view data |
| 153–183 | `showProfile(req, res, next)` — loads and renders `GET /scholar/:username` |
| 186–247 | `updateBio(req, res, next)` — validates and saves the owner's research bio |
| 250–256 | `module.exports` — exports profile route handlers |

#### Purpose & Data Flow

- Profile lookup, public qualified lists, owner-only revision drafts, title tiers, and bio updates use asynchronous parameterized `db.execute({ sql, args })` calls.
- Qualified academic and Olympiad publications are queried separately and require `review_status = 'qualified'` plus `is_anonymous = 0`. Revision-requested records are queried only for the matching profile owner and also require `is_anonymous = 0`.
- `buildLadder` uses persisted points/current-title values and ordered `titles_catalog` thresholds to calculate each ladder independently, including next title, points remaining, progress percentage, and perk descriptions.
- `updateBio` requires a valid logged-in user whose session ID matches the profile ID. It permits clearing a bio, caps it at 5,000 characters, and writes only `cv_bio`.

#### Governance/Guardrail Verification

- Anonymous uploads are excluded by SQL from every public qualified list and every owner draft list. No anonymous paper title, abstract, or ID is passed to the profile template.
- Only an owner receives `privateRevisionDrafts` or an editable bio form; non-owner POST attempts return HTTP 403, and unauthenticated writes redirect to login.
- Bio validation is manual `if/else` logic. Route usernames and bio lengths are checked before database use, and user-derived SQL values are passed through `args`.
- Panel badges are restricted to the known committee tags and only rendered when the persisted profile role is `panel_member`.

### `routes/profile.js`

#### Line Range & Signature

| Lines | Route / signature |
|---|---|
| 1–6 | Imports Express and profile controller handlers |
| 8–10 | `GET /:username` profile read and `POST /:username/bio` owner bio update |
| 13 | `module.exports` — exports the profile router |

#### Purpose & Data Flow

- The router is mounted at `/scholar`, mapping the read route to `/scholar/:username` and the owner bio form to `/scholar/:username/bio`.
- Route definitions remain thin; parameterized queries, validation, ownership checks, and view data stay in the controller.

#### Governance/Guardrail Verification

- The URL username identifies a profile but never an account for bio mutation; the controller compares the persisted profile ID to `req.session.user.id`.
- Profile reads are public, while all bio writes are owner-only.

### `views/profile.ejs`

#### Line Range & Signature

| Lines | Template block |
|---|---|
| 1–30 | Shared layout, scholar CV heading, batch year, and update status |
| 31–82 | Left-column panel crest and owner-editable/public research bio |
| 85–149 | Separate academic and Olympiad qualified publication lists plus private owner drafts |
| 150–220 | Right-column maker and proofreader ladders, thresholds, progress, and perks |
| 224–226 | Shared footer and document close |

#### Purpose & Data Flow

- The left column presents scholar identity, a conditional committee crest, a public research bio, and separate qualified academic/Olympiad publications.
- The signed-in owner receives a bio editor and a separate private revision-draft list. The template does not receive anonymous papers.
- The right column emphasizes Reviewer-Maker standing and presents Proofreader standing as a separate, subdued ladder. It shows current title, points, next milestone, progress, and catalog perks; explanatory text distinguishes qualified-deposit points (15/25/10) from verified helpful-review points (2).

#### Governance/Guardrail Verification

- All profile-provided strings use escaped EJS output. The bio editor appears only when `isOwner` is true, and drafts are rendered only from the owner-filtered controller data.
- Anonymous uploads are not displayed, including to the owner, and publication sections label only qualified non-anonymous records.
- Inline EJS comments explain the display conditions for the committee crest, bio editor, publication lists, and private drafts.

### `public/css/empire-theme.css`

#### Line Range & Signature

| Lines | Styling responsibility |
|---|---|
| 365–382 | Bio whitespace, CV publication lists, and title-ladder spacing |

#### Purpose & Data Flow

- Bio line breaks remain readable, publication entries use archive separators, and title-ladder lists retain clear hierarchy inside existing Empire and Bulma cards.

#### Governance/Guardrail Verification

- Styling reuses existing theme variables and the already established `.crest-panel-member`, `.ladder-maker`, `.ladder-proofreader`, and committee badge classes; it adds no framework or runtime dependency.

### Integration Changes

#### Line Range & Signature

| File / lines | Integration |
|---|---|
| `app.js` 18, 119 | Imports and mounts `profileRouter` at `/scholar` before placeholders |
| `views/partials/navbar.ejs` 59 | Existing signed-in profile link targets `/scholar/:username` |

#### Purpose & Data Flow

- The app supplies session identity, taxonomy, branding, and the shared libSQL client; the profile feature uses `users`, `papers`, and `titles_catalog`.
- User standing is read from the dual-ladder totals/title fields updated by `utils/pointsEngine.js`; the profile does not independently award or recalculate points.

#### Governance/Guardrail Verification

- The profile router replaces the `/scholar` placeholder without changing the existing navbar URL contract.
- Private revision data is authorized by profile ID on every request; visibility is not controlled by an untrusted query or form field.
- `README.md` documents local setup, environment configuration, database target selection, and Vercel deployment for La Codex Agham.

### Scholar Profile Verification

- A temporary-SQLite HTTP integration test rendered qualified academic work, both title ladders, and the panel crest with assigned org badges.
- It verified anonymous qualified/revision papers are absent, while a non-anonymous `needs_revision` draft appears only to its owner.
- It confirmed bio changes reject unauthenticated and non-owner requests, accept owner updates, reject bios over 5,000 characters, and return expected errors for invalid/missing usernames.
- JavaScript syntax and whitespace checks passed; the temporary database was removed after testing.

## Prompt 7.3 — Async libSQL Controllers and Points Engine

- `app.js`, all six feature controllers, and `utils/pointsEngine.js` now use the shared `@libsql/client` connection with parameterized `db.execute({ sql, args })` operations.
- Peer-review consensus, panel qualification, user registration, and verified-solution writes use asynchronous write transactions. The points engine can join a caller's transaction so qualification or review status and derived standings commit together.
- Existing manual validators, panel rubric/peer-consensus gates, review-triggered revision rules, alias masking, and separate maker/proofreader calculations remain in force. Database and network errors are forwarded to the central Express error handler.
- An isolated local-libSQL HTTP integration exercised registration/login, anonymous paper deposit and public masking, peer review, panel qualification, points recalculation, forum thread/comment/solution writes, profile reads, negative-review revision requests, and author revision reset.
- Syntax checks and `git diff --check` passed. Turso credentials were placeholders during validation, so remote database connectivity was not exercised.

## Prompt 7.4 — Vercel Blob Uploads and Native Express Export

- `routes/papers.js` now uses `multer.memoryStorage()` and performs no upload-directory creation or local writes. File formats/MIME types remain allow-listed; individual and aggregate upload sizes are capped at 4 MiB to fit serverless request limits.
- `paperController.js` uploads each in-memory buffer with `put(..., { access: 'public' })`, saves the returned Blob URL directly in the corresponding paper path column, removes newly created blobs after a failed save, and deletes replaced Blob objects after a successful revision.
- Paper-detail and homepage media links use HTTPS Blob URLs directly and retain `/uploads/` fallback for legacy local paths.
- `app.js` starts a listener only for direct local execution and exports the Express app for `@vercel/node`. The real Blob service requires `BLOB_READ_WRITE_TOKEN`; use a configured Vercel Blob store for deployment verification.
