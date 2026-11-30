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
| 38–55 | `MATERIAL_CATEGORIES` — exported category map with total weights and publication-point split |
| 54–59 | `module.exports` — CommonJS export of the three constants |

This file defines constants only; it has no functions, request inputs, database access, or DOM bindings.

#### Purpose & Data Flow

- `ACADEMIC_SUBJECTS` supplies canonical academic discipline choices to downstream forms and filters.
- `INTERNATIONAL_OLYMPIADS` supplies canonical Olympiad codes, display names, and known local training-group mappings. `localOrg: null` means the project baseline did not specify a mapping; consumers should not treat it as an invented affiliation.
- `MATERIAL_CATEGORIES` maps stable category keys to labels, total maker-point weights, and the two points awarded on publication; the points engine awards the remaining balance on accreditation.
- `module.exports` makes these values available to Node.js/Express modules such as validators, controllers, and EJS route data.

#### Governance/Guardrail Verification

- The academic and Olympiad lists each contain 14 entries; no Philosophy Olympiad is included.
- Category keys remain `self_written_material`, `self_written_exam`, and `solution_key`, with total weights 15, 25, and 10; each grants 2 points on publication and the remainder on accreditation.
- No SQL is executed in this file. Database consumers must use prepared statements.
- No input validation is performed here. Request validation remains the responsibility of manual `if/else` checks in `middleware/validate.js`.
- The taxonomy contains no user identity data and performs no anonymity masking. Public attribution masking remains the responsibility of the relevant output/controller layer.
- Publication points are part of the canonical category metadata; accreditation is required only for the larger bonus.

## Prompt 1.2 — Database Schema and Production Catalogs

### `db/init.js`

#### Line Range & Signature

| Lines | Constant / function / schema |
|---|---|
| 1–15 | Dotenv initialization, libSQL client imports, local fallback path, and point constants |
| 18–156 | `SCHEMA_STATEMENTS` — table definitions for users, papers, reviews, evaluations, forum, ladders, and badges |
| 158–189 | `TITLE_CATALOG`, `BADGE_CATALOG`, and `seedCatalogs(db)` — idempotently initialize application catalogs |
| 191–262 | `recalculateAllUserStandings(db)` — derives existing maker/proofreader totals and titles from source records |
| 264–276 | `createLocalClient(databasePath)` — creates an isolated libSQL client for a file or in-memory database |
| 278–288 | `getDefaultDatabaseTarget()` — selects configured Turso or the local archive path |
| 291–331 | `initializeDatabase(databasePath)` — creates schema/catalogs and recalculates standings in a checked write transaction |
| 335–348 | `runInitializer()` — executes the CLI workflow, reports errors, and closes the shared client |
| 353–356 | `module.exports` — exports `initializeDatabase` for setup scripts and isolated tests |

#### Purpose & Data Flow

- Running `npm run init-db` loads `.env` and initializes Turso when both non-placeholder cloud credentials are configured; otherwise it initializes the local `db/archive.db`. Importing the module does not initialize a database as a side effect. Tests and setup scripts may pass a separate file path or `:memory:` to `initializeDatabase`.
- `initializeDatabase` enables and verifies SQLite foreign-key enforcement before opening a write transaction. It creates missing tables, upserts only the title and badge catalogs, recalculates standings for accounts that already exist, checks foreign-key integrity, and commits atomically. It does not create demo users, papers, reviews, threads, comments, panel evaluations, or badge awards.
- Re-running initialization preserves existing accounts and community content; it is not a data-reset operation. Use the separate guarded reset command only when deliberately clearing all account and archive data.
- `seedCatalogs` uses parameterized asynchronous `db.execute({ sql, args })` calls. The title and badge catalogs are application configuration; user accounts, `user_badges`, and all content tables start empty on a new database.
- `recalculateAllUserStandings` derives maker points from published papers and accreditation, proofreader points from verified helpful reviews, and selects the highest matching title from `titles_catalog`. With no accounts or contributions, no standing rows are created.

#### Governance/Guardrail Verification

- `PRAGMA foreign_keys = ON` is set and verified before schema/catalog work; user, paper, review, panel, thread, comment, title, and badge relations use foreign keys. A final `PRAGMA foreign_key_check` runs before commit.
- Database reads and writes use parameterized libSQL `execute` calls; no request-provided values are accepted by this initializer.
- Table checks constrain role, track, category, verdict, status, point ranges, rubric ranges, boolean flags, and valid comment target shape.
- Initialization does not create users or community records. Manual request validation, peer-review status transitions, and accreditation decisions remain application/controller responsibilities.
- Runtime controllers and the points engine use asynchronous libSQL; uploads use Vercel Blob with local `/uploads/` fallback for legacy records.

### `db/reset.js`

#### Purpose & Safety

- `npm run reset-db -- --local --confirm` clears all user accounts, papers, peer reviews, panel evaluations, forum threads, comments, attachments, and user badge awards from the local `db/archive.db`.
- `npm run reset-db -- --turso --confirm-turso <configured-database-host>` targets Turso only when the typed host exactly matches `TURSO_DATABASE_URL` and both non-placeholder cloud credentials are present.
- Both reset modes require explicit confirmation. The reset is transactional, validates required tables and foreign keys, and preserves the schema plus `titles_catalog` and `badges`. Blob objects are not enumerated or deleted by the reset command.
- Importing the reset module performs no database operations. The reset command was not run as part of this change; take a backup and verify the target before using it.

## Prompt 1.3 — Server Bootstrap and Manual Validation

### `middleware/validate.js`

#### Line Range & Signature

| Function | Responsibility |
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
- `validatePanelEvaluation` validates data shape only. The panel controller must still enforce the rubric average, peer-review consensus, and revision-request threshold before awarding accreditation.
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

- Local startup fails explicitly if `db/archive.db` is absent; the initializer enables foreign-key enforcement and verifies foreign-key integrity before committing schema/catalog changes.
- The local listener is guarded by `require.main === module`; Vercel receives the unstarted Express app through `module.exports`.
- `dotenv` loads local `.env` values before runtime dependencies are initialized; Vercel-provided environment variables remain available through `process.env`.
- A configured production `SESSION_SECRET` must be at least 32 characters. If unset, the app generates an ephemeral process-only secret and logs a warning; deployments should configure a stable secret.
- The built-in `express-session` MemoryStore is explicitly marked as scaffold-only and must be replaced with a persistent store before multi-process deployment.
- Paper lifecycle, forum, panel, auth, and profile routes use session identity and controller checks; async database/network failures flow to the central Express error handler, remaining placeholders do not perform writes, and unknown paths return 404.
- Uploads use randomized Vercel Blob paths with constrained file fields/types. Panel accreditation and point awards remain outside this validator.
- No session identity is rendered directly by this bootstrap beyond the `currentUser` local. Anonymous masking remains an output-layer responsibility, including the public-record sanitizer used by paper and forum detail controllers.

### Runtime Dependency and Ignore Files

#### Line Range & Signature

| File and lines | Purpose |
|---|---|
| `package.json` 1–22 | Defines `npm run dev`, `npm run init-db`, `npm run reset-db`, cloud adapter dependencies, and a patched transitive Zod version |
| `package-lock.json` 1–1712 | Pins the resolved npm dependency tree for repeatable installation; no functions |
| `.gitignore` 1–8 | Excludes installed dependencies, local environment files, the mutable archive, and SQLite sidecars |
| `.env.example` 1–5 | Safe-to-commit local environment template with placeholder values |
| `.env` 1–5 | Local environment values; ignored by Git and currently contains placeholders |

#### Purpose & Data Flow

- `package.json` is the direct dependency manifest used by npm; `package-lock.json` records exact transitive resolutions.
- `dotenv` reads `.env` for local runs. `.env.example` documents the five required variable names and placeholder values; replace placeholders locally only.
- `npm run dev` starts `app.js`, which listens on `PORT` or defaults to port `3001`.
- `npm run init-db` runs the async libSQL initializer. It selects Turso when both non-placeholder cloud credentials are configured and otherwise creates/updates the local `db/archive.db`.
- `npm run init-db` creates catalogs only; it does not seed accounts or sample activity and does not delete existing records.
- `npm run reset-db` requires a target and confirmation flag. Local resets use the local archive only; Turso resets require explicitly naming the confirmed database host. Both modes delete all accounts and user-generated records while preserving catalogs.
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
| 278–329 | `.badge-academic`, `.badge-olympiad`, and accredited/unaccredited/revision status banners |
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
- Palette mapping reserves gold for Empire rules, seals, and maker accents; Azure for light-mode emphasis; Gules for Olympiad/revision marks; and distinct green/gold/red foreground-and-surface pairs for accredited, unaccredited, and revision states. Bulma primary/light buttons and select indicators inherit the same Azure/gold tokens; muted text, borders, and focus rings use theme-specific contrast-safe tokens.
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
| 31–44 | Archive, academic, Olympiad, forum, upload, and conditional accreditation-desk links |
| 46–72 | Theme toggle and session-dependent scholar/sign-in/register/sign-out controls |
| 75–99 | Vanilla JS burger listener — toggles Bulma active classes and `aria-expanded` |

#### Purpose & Data Flow

- `archiveName` and `currentUser` come from the global `res.locals` middleware in `app.js`.
- The accreditation desk appears only when `currentUser.role === 'panel_member'`; profile and sign-out controls appear only for a signed-in user.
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
| 11–21 | Maker-category publication/accreditation point splits and verified-proofreader points |
| 23–29 | Panel accreditation threshold and public revision-request explanation |
| 31–36 | Archive/institution closing line and deferred `/js/app-client.js` import |

#### Purpose & Data Flow

- `institutionName` and `archiveName` are rendered from global EJS locals.
- The legend communicates publication plus accreditation maker points (15/25/10 total), 2 verified-proofreader points, the panel rubric/peer consensus gate, and public revision-request handling.
- Bulma columns stack the institutional, points, and accreditation sections on mobile screens.
- `app-client.js` is loaded deferred so shared theme and DOM bindings execute after parsing.

#### Governance/Guardrail Verification

- The footer distinguishes publication points from the optional accreditation bonus and separates maker points from proofreader points.
- It does not award points or decide accreditation; those actions remain server-side governance responsibilities.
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
- The anonymous-upload explanation distinguishes public masking from private account linkage and explains that publication and accreditation points remain attached to the private account.

#### Governance/Guardrail Verification

- Track, discipline, and category options are emitted from canonical server locals; browser logic only filters which track's options are visible.
- The form contains no client-authored point award or accreditation status. Accreditation remains a server/panel governance decision; publication is immediate.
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
- Anonymity is posted as a form choice, not used to erase the author's private identity; accreditation and point/title calculations remain outside this script.
- Missing composer controls safely skip initialization; missing KaTeX is reported when math is present, and no success-shaped rendering fallback is provided.
- Browser verification covered academic/Olympiad option switching, Markdown preview and KaTeX, proof-box output, HTML-as-text safety, toolbar math insertion, print CSS visibility, and the print-button call.

## Prompt 4.1 — Reviewer Upload, Peer Review, and Revision Lifecycle

### `routes/papers.js`

#### Key Routes and Middleware

| Route / middleware | Responsibility |
|---|---|
| Upload policies | Allowlisted document/media/thumbnail/gallery MIME-extension pairs; 4 MiB aggregate file cap |
| `multer.memoryStorage()` | Field, size, part, and count limits; gallery accepts up to 64 images |
| `acceptPaperFiles` | Accepts known fields, enforces aggregate size, and reports upload errors |
| `requireAuthenticatedUser` | Requires an integer user id in the session |
| Routes | GET `/compose`, POST `/papers`, GET `/papers/:id`, peer-review POST, and revision POST |
| `module.exports` | Exports the router |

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

#### Key Functions

| Function | Responsibility |
|---|---|
| `getDatabase`, `readPaperId`, `getUploadReference`, `getUploadedImages` | Resolve the shared database, validate IDs, and map memory uploads to Blob URLs |
| `createPaper` | Uploads manuscript assets and gallery photos; saves attachment rows and publication points transactionally |
| `showPaper` | Loads metadata, reviews, evaluations, and paper image attachments; sanitizes anonymous records |
| `submitPeerReview` | Writes one review per user/paper, applies peer thresholds, and recalculates standing inside a write transaction |
| `revisePaper` | Enforces author/status checks, uploads replacements and additional images, and resets review status transactionally |
| `buildCitations`, `hasUploadedFile` | Build public citations and detect optional file fields |

#### Purpose & Data Flow

- Every database operation uses asynchronous parameterized `db.execute({ sql, args })` calls. Shared `utils/blobStorage.js` uploads supplied document/media/thumbnail and gallery buffers; returned URLs are stored directly in the corresponding paper path columns or `attachments` rows. Deposit inserts `review_status = 'pending_panel'`, publishes immediately, awards 2 maker points, and links `author_id` privately.
- Peer-review creation rejects the paper author and duplicate reviewers. A libSQL write transaction counts verdicts and marks `needs_revision` when requests are at least two or exceed positive verdicts.
- Revisions require the exact original `author_id` and `needs_revision` state. Revised text, a document/media file, or an image is required; the update increments `revision_count`, adds any new gallery rows in the same transaction, clears panel notes, and returns status to `pending_panel`.
- Public paper and review queries select `CASE`-masked author labels and omit usernames for anonymous users. `showPaper` computes ownership before passing records through `sanitizePublicAuthor`, so the view receives no private author IDs for anonymous records.
- Replaced Blob objects are deleted only after new database references are saved; newly created Blob objects are deleted if a later upload or database write fails. Database and Blob failures call `next(error)` and use the central Express error handler.

#### Governance/Guardrail Verification

- Peer-review rubric/verdict values are validated before persistence. No client-supplied status, author ID, point value, or accreditation field is trusted.
- Anonymous uploads/reviews preserve the private foreign-key identity while their public display name is the generated alias.
- This controller invokes the async standing engine on the active transaction for publication and when peer consensus removes an accreditation bonus.
- BibTeX/APA and user-authored text are rendered through escaped EJS output. The controller does not emit user Markdown as HTML.
- The schema permits one peer review per user per paper; duplicate review attempts return HTTP 409.

### `views/paper-detail.ejs`

#### Line Range & Signature

| Lines | Template block |
|---|---|
| 1–72 | Shared page layout, Empire header, track/category seals, and publication/accreditation state banners |
| 74–98 | Four accessible tab triggers for manuscript, peer reviews, panel accreditation, and citations |
| 100–150 | Manuscript/abstract, thumbnail, PDF/video/audio players, and escaped Markdown source |
| 152–223 | Peer-review form, scores/feedback/anonymity, and masked review list |
| 224–248 | Panel accreditation rubric and decision history |
| 249–280 | Downloads and copyable BibTeX/APA citations |
| 281–320 | Author-only revision drawer and multipart revised-version form |
| 321–323 | Shared footer and document close |

#### Purpose & Data Flow

- The view displays paper metadata and the controller-computed public attribution. It never outputs an anonymous author's username.
- Tab buttons target matching `.tab-panel` IDs; shared `app-client.js` applies ARIA tab behavior and citation-copy feedback.
- The `needs_revision` banner distinguishes peer-requested revisions from panel recommendations while explicitly retaining public availability. Only `canRevise`, computed by comparing the private session ID to `paper.author_id`, reveals the re-upload drawer.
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
| 1–5 | Taxonomy import and fixed proofreader award |
| 7–45 | `calculateMakerPoints(contributions)` — validates grouped source counts and computes publication/accreditation totals |
| 47–153 | `recalculateUserStanding(db, userId, activeTransaction)` — asynchronously recomputes both point totals/titles, using an existing transaction when supplied |
| 155–158 | `module.exports` — exports both maker calculation helpers |

#### Purpose & Data Flow

- Maker points are recomputed from all published papers: each contributes 2 points, and each `qualified` paper adds the remaining category bonus from `MATERIAL_CATEGORIES` (13/23/8).
- Proofreader points are recomputed as two points for every peer review with `is_helpful_verified = 1`.
- The highest eligible maker and proofreader thresholds are selected separately from `titles_catalog`; absent thresholds store a `NULL` current title.
- Parameterized `db.execute({ sql, args })` queries derive both ladders from persisted source rows. Profiles use the same pure maker-point calculation to show accurate totals without requiring a migration; writes persist recalculated totals transactionally.

#### Governance/Guardrail Verification

- All source queries and updates are asynchronous parameterized libSQL calls with bound user IDs.
- Invalid database handles and user IDs throw; a missing user or unknown published category also fails explicitly.
- Point totals derive from persisted publication/accreditation/review rows, not request-provided values. Revision requests remove only the accreditation bonus, not publication points.

### `routes/panel.js`

#### Line Range & Signature

| Lines | Route / middleware |
|---|---|
| 1–6 | Express, manual validator, and panel controller imports |
| 8–10 | Router-wide committee authorization |
| 12–18 | `GET /panel`, validated `POST /panel/papers/:id/accreditation`, and legacy `/evaluation` alias |
| 20–21 | Router export |

#### Purpose & Data Flow

- The router applies the panel-member gate before rendering or submitting an accreditation decision.
- Accreditation requests use the existing manual validator before entering the controller; no client-supplied status or points are accepted.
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
| 80–135 | `showDocket(req, res, next)` — asynchronously loads public, unaccredited papers, masked attribution, rubric state, and consensus counts |
| 138–277 | `submitAccreditation(req, res, next)` — validates state, organization membership, rubric/consensus gates, and transactionally saves accreditation/evaluation/standing |
| 280–287 | Exports route middleware, handlers, and supported organization tags |

#### Purpose & Data Flow

- The docket lists all unaccredited papers, masks anonymous authors, shows assigned committee tags, and summarizes positive/revision peer-review counts.
- Committee organization choices are restricted to the member's stored, allow-listed `org_tags`; unsupported or unassigned tags are rejected.
- Awarding the accreditation seal (stored as `qualified`) requires a rubric average of at least 4.0, at least one positive peer review, more positive than revision-requesting reviews, and fewer than two revision requests.
- `needs_revision` recommendations require remarks but do not require positive consensus; the paper remains public and can still be reconsidered for accreditation. Either decision updates the paper and upserts that panelist's rubric record.
- Accreditation status, evaluation history, and the author's recalculated standing commit in one asynchronous libSQL write transaction. Already-accredited papers cannot be re-evaluated through this desk.

#### Governance/Guardrail Verification

- Session role checks are repeated against the database so a stale/forged `panel_member` session cannot reach committee operations.
- Anonymous author labels are selected with `CASE`; the docket query does not expose private author IDs/usernames.
- All dynamic SQL values are passed through `args`. Rubric bounds and decision values are manually validated before the controller; average, review consensus, paper state, and assigned-tag membership are checked server-side.
- The `panel_evaluations` uniqueness constraint is handled with a parameterized upsert for a panelist's existing evaluation.
- Database/network errors are forwarded with `next(error)` to the central Express error handler.
- Browser sliders update only their adjacent visible outputs; the server remains authoritative for every score and accreditation gate.

### `views/panel-docket.ejs`

#### Line Range & Signature

| Lines | Template block |
|---|---|
| 1–10 | Shared document head and navbar |
| 12–39 | Empire committee heading, supported/assigned org tags, and save confirmation |
| 42–70 | Public unaccredited paper cards, archive metadata, masked author, and category/discipline seals |
| 72–86 | Peer-review consensus counts and accreditation availability state |
| 88–182 | Organization selection, three rubric sliders, decision, remarks, and submission form |
| 184–185 | Shared footer |
| 188–207 | Slider-to-output DOM binding |
| 208–209 | Document close |

#### Purpose & Data Flow

- EJS receives only controller-selected unaccredited public papers and privacy-masked author display names.
- Every supported committee group is displayed, with the member's assigned tags emphasized; the accreditation selector contains only assigned tags.
- Each card shows community consensus and three 1–5 rubric sliders for rigor, clarity, and originality. A revision recommendation is the safe default and never unpublishes the deposit.
- The inline DOM binding updates each `<output>` beside its slider; server validation and controller checks independently revalidate submitted values and accreditation requirements.

#### Governance/Guardrail Verification

- EJS dynamic text and attributes use escaped output. Anonymous papers display their public alias rather than a username.
- The form is omitted for panel accounts with no assigned supported organization tags.
- Accreditation criteria are shown as text, and consensus/status indicators include words rather than relying only on color.
- Inline EJS comments explain the data/display blocks, and inline JavaScript comments document the score-output DOM binding.

### Accreditation and Standing Verification

- A seeded-SQLite HTTP integration check confirmed ordinary scholars and sessions with a forged panel role receive 403, while a persisted panel member can render and submit the docket.
- The integration check accredited a seeded paper only after a passing rubric and positive peer consensus, verified publication plus accreditation maker points and two proofreader points, and confirmed repeated recalculation is idempotent.
- It also confirmed that no-review accreditation is rejected, a below-threshold rubric cannot award a seal, a revision recommendation is accepted with remarks, and peer-triggered revision removes only the accreditation bonus.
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

- `readHomeFilters` accepts all/academic/Olympiad/unaccredited filters, retains `needs-review` as a compatibility alias, and limits search input to 200 characters. Unknown disciplines return HTTP 400 rather than entering the query.
- `showHome` uses asynchronous parameterized `db.execute({ sql, args })` queries for papers and (except for unaccredited-only) active threads. Escaped `LIKE` patterns preserve literal search behavior.
- `showHome` obtains the shared libSQL connection, assigns category labels and publication/accreditation point splits, merges/sorts both result sets newest-first, and renders `views/index.ejs`.
- Paper and thread queries choose public author attribution in SQL; anonymous records expose their alias rather than a username. Only canonical taxonomy choices are used to classify threads.

#### Governance/Guardrail Verification

- The homepage is server-rendered with EJS and uses parameterized libSQL queries; no client-side framework or schema-validation library is introduced.
- Every paper is publicly listed immediately. Unaccredited papers display publication points and the larger potential accreditation bonus separately.
- Invalid filters, oversized terms, and invalid disciplines return HTTP 400. Async query errors are forwarded to Express error handling.

### `controllers/forumController.js`

#### Handler Reference

| Function | Responsibility |
|---|---|
| `showForum` | Validates search filters and renders categorized boards and matching threads |
| `createThread(req, res, next)` | Stores a validated thread, optional Blob image attachments, and private authorship |
| `showThread(req, res, next)` | Loads attachment galleries and deletion permissions, then sanitizes anonymous records |
| `createComment(req, res, next)` | Stores a reply with optional Blob images, private authorship, and anonymity |
| `markVerifiedSolution(req, res, next)` | Transactionally verifies one solution for the thread author |
| `deleteThread` / `deleteComment` | Recheck persisted ownership/admin/panel permissions and remove content transactionally |
| `requireAuthenticatedUser`, `readRouteId`, `getAccountPermissions` | Validate signed-in identity and fetch persisted permissions |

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
- Forum content is standalone and supports optional image attachments; comments link directly to threads without claiming nested-reply support.

### `routes/forum.js`

#### Key Routes and Middleware

| Route / middleware | Responsibility |
|---|---|
| Current routes | `GET /`, authenticated multipart `POST /`, `GET /:id`, multipart `POST /:id/comments`, verified-solution POST, thread-delete POST, and reply-delete POST |
| Upload middleware | Memory-only image parsing, JPEG/PNG/WebP allowlist, 4 MiB aggregate cap, 64-image finite count cap |
| `module.exports` | Exports the router |

#### Purpose & Data Flow

- Public reads are separated from authenticated contribution actions. Creation POST routes pass through the session-user guard, image parser, and `validateThreadOrComment` before controller writes; deletion handlers independently recheck permissions from persisted rows.
- The route module contains no SQL; parameterized database work and resource-ownership checks stay in the controller.

#### Governance/Guardrail Verification

- Route order preserves the static board path before the parameterized thread path.
- Authentication, manual validation, and transactional authorization checks are applied at their respective layers; route-level guards are not treated as a substitute for controller ownership checks.

### `views/index.ejs`, `views/forum.ejs`, and `views/thread-detail.ejs`

#### Line Range & Signature

| File / lines | Template responsibility |
|---|---|
| `views/index.ejs` 1–165 | Search-first archive form, unaccredited filter pill, and mixed paper/thread live stream |
| `views/forum.ejs` | Academic/Olympiad directory grids, authenticated multipart thread form, and searchable thread list |
| `views/thread-detail.ejs` | Standalone problem, image galleries, discussion replies, and conditional solution/delete controls |

#### Purpose & Data Flow

- Each page includes the shared head, navbar, and footer partials, preserving the site-wide theme, navigation, KaTeX, and governance legend.
- The homepage submits search filters through GET and renders one stream containing public paper metadata/thumbnails and open problem threads. Its point label distinguishes publication points from the optional accreditation bonus.
- The forum template loops over both canonical taxonomies and offers a multipart problem form only to a signed-in scholar. The detail template shows image galleries and conditionally renders solution/delete actions based on controller-computed permissions.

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

- Login accepts username or email and queries users with parameterized, case-insensitive libSQL. Invalid credentials receive one generic message; accounts with null password hashes cannot authenticate, and clean initialization creates no accounts.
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

- Profile lookup, public academic/Olympiad lists, maker-point source rows, title tiers, and bio updates use asynchronous parameterized `db.execute({ sql, args })` calls.
- Academic and Olympiad publications are queried separately and include every status while requiring `is_anonymous = 0`; anonymous deposits remain excluded from public profiles.
- `buildLadder` uses persisted points/current-title values and ordered `titles_catalog` thresholds to calculate each ladder independently, including next title, points remaining, progress percentage, and perk descriptions.
- `updateBio` requires a valid logged-in user whose session ID matches the profile ID. It permits clearing a bio, caps it at 5,000 characters, and writes only `cv_bio`.

#### Governance/Guardrail Verification

- Anonymous uploads are excluded by SQL from every public publication list. No anonymous paper title, abstract, or ID is passed to the profile template.
- Only an owner receives an editable bio form; non-owner POST attempts return HTTP 403, and unauthenticated writes redirect to login.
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
| 85–149 | Separate public academic and Olympiad publication lists with accreditation states |
| 150–220 | Right-column maker and proofreader ladders, thresholds, progress, and perks |
| 224–226 | Shared footer and document close |

#### Purpose & Data Flow

- The left column presents scholar identity, a conditional committee crest, a public research bio, and separate academic/Olympiad publications spanning accreditation states.
- The signed-in owner receives a bio editor; all listed non-anonymous deposits are already public, and the template never receives anonymous papers.
- The right column emphasizes Reviewer-Maker standing and presents Proofreader standing as a separate, subdued ladder. It shows current title, points, next milestone, progress, and catalog perks; explanatory text distinguishes publication points, accreditation bonuses (13/23/8), and verified helpful-review points (2).

#### Governance/Guardrail Verification

- All profile-provided strings use escaped EJS output. The bio editor appears only when `isOwner` is true.
- Anonymous uploads are not displayed, including to the owner; public publication sections show accreditation state for non-anonymous records.
- Inline EJS comments explain the display conditions for the committee crest, bio editor, and publication lists.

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

- A temporary-SQLite integration check rendered public academic work, both title ladders, and the panel crest with assigned org badges.
- It verified non-anonymous deposits are listed publicly across accreditation states and anonymous papers remain excluded from profile publication lists.
- It confirmed bio changes reject unauthenticated and non-owner requests, accept owner updates, reject bios over 5,000 characters, and return expected errors for invalid/missing usernames.
- JavaScript syntax and whitespace checks passed; the temporary database was removed after testing.

## Prompt 7.3 — Async libSQL Controllers and Points Engine

- `app.js`, all six feature controllers, and `utils/pointsEngine.js` now use the shared `@libsql/client` connection with parameterized `db.execute({ sql, args })` operations.
- Peer-review consensus, panel accreditation, user registration, and verified-solution writes use asynchronous write transactions. The points engine can join a caller's transaction so publication/accreditation status and derived standings commit together.
- Existing manual validators, panel rubric/peer-consensus gates, review-triggered revision rules, alias masking, and separate maker/proofreader calculations remain in force. Database and network errors are forwarded to the central Express error handler.
- An isolated local-libSQL HTTP integration exercised registration/login, anonymous paper deposit and public masking, peer review, panel qualification, points recalculation, forum thread/comment/solution writes, profile reads, negative-review revision requests, and author revision reset.
- Syntax checks and `git diff --check` passed. Turso credentials were placeholders during validation, so remote database connectivity was not exercised.

## Prompt 7.4 — Vercel Blob Uploads and Native Express Export

- `routes/papers.js` uses `multer.memoryStorage()` and performs no upload-directory creation or local writes. File formats/MIME types remain allow-listed; individual and aggregate upload sizes are capped at 4 MiB to fit serverless request limits.
- `paperController.js` uploads each in-memory buffer with `put(..., { access: 'public' })`, saves the returned Blob URL directly in the corresponding paper path column or attachment record, removes newly created blobs after a failed save, and deletes replaced document/media/thumbnail blobs after a successful revision.
- Paper-detail and homepage media links use HTTPS Blob URLs directly and retain `/uploads/` fallback for legacy local paths.
- `app.js` starts a listener only for direct local execution and exports the Express app for `@vercel/node`. The real Blob service requires `BLOB_READ_WRITE_TOKEN`; use a configured Vercel Blob store for deployment verification.

## Prompt 8.3 — Open Publishing and Panel Accreditation

This section supersedes the earlier panel-approval visibility and points behavior described above.

- No database columns, tables, or stored status values were renamed or removed. `papers.review_status` continues to use `pending_panel`, `qualified`, and `needs_revision`; these values now describe accreditation state, not publication access.
- Every new deposit is public immediately. `pending_panel` means published and awaiting optional accreditation, `qualified` means the panel accreditation seal was awarded, and `needs_revision` records a public revision recommendation. Revision requests never unpublish a paper.
- The homepage lists papers in every state. Its `Unaccredited` filter includes all papers whose status is not `qualified`; the previous `needs-review` query value remains accepted as a compatibility alias.
- Scholar profiles list all non-anonymous academic and Olympiad deposits, each labeled with its accreditation state. Anonymous deposits remain excluded from public profile lists.
- `/panel` is an optional accreditation desk for unaccredited published deposits. The new `POST /panel/papers/:id/accreditation` route records panel decisions; the former `/evaluation` endpoint remains as a compatibility alias. Awarding a seal still requires the 4.0/5 rubric threshold and positive peer consensus; recommending revision leaves the work public.
- Each category preserves its existing maximum maker points (15 / 25 / 10). A public deposit earns 2 points immediately; accreditation adds the balance (13 / 23 / 8). Standing recalculation uses persisted publication and accreditation states, so revoking a seal removes only the accreditation bonus. Profile totals are computed from source rows, so existing accounts display the updated policy without a database migration.
- `db/init.js` creates the same schema and application catalogs without adding sample accounts or content. Its standing calculation uses the same split-point rule to refresh persisted totals for existing users. No destructive Turso migration is required for this transition.
- The composer, archive cards, paper detail, profile, panel desk, and shared footer distinguish public availability from the optional accreditation seal. `.status-accredited` and `.status-unaccredited` use the existing contrast-safe success and pending theme tokens.
- An isolated SQLite integration check passed for immediate publication points, the accreditation bonus and its removal after revision, public-profile visibility, the unaccredited/legacy filters, and an authorized panel accreditation decision.

## Prompt 8.5 — Multi-Image Attachments and Forum Deletion

### Schema and migration

- `db/init.js` creates `attachments` with one Blob URL per image and an exactly-one-owner constraint across `paper_id`, `thread_id`, and `comment_id`. MIME checks allow JPEG, PNG, and WebP; indexes support paper, thread, and reply galleries.
- Initialization adds `users.is_admin INTEGER NOT NULL DEFAULT 0` to existing user tables when missing. It does not rebuild or change the existing `role` constraint, whose `panel_member` value is also authorized to moderate.
- `db/reset.js` deletes attachment rows before their owners but does not delete remote Blob objects. Existing schema/data should be backed up before applying initialization to a production database.

### Upload and display flow

- Paper deposit/revision and forum thread/reply forms accept multiple JPEG, PNG, or WebP images. Multer uses memory storage, checks filename extension against MIME type, and enforces a 4 MiB aggregate file cap.
- Each request accepts at most 64 images as a finite multipart safety ceiling. Paper requests may additionally include one document, one media file, and one thumbnail. This bounded count prevents unbounded serverless buffering even though ordinary image use is not count-limited more narrowly.
- `utils/blobStorage.js` creates opaque randomized Blob object names, limits concurrent gallery uploads, tracks newly created URLs for compensation, and deletes only URLs on the default public Vercel Blob host.
- `controllers/paperController.js` inserts image attachment rows in the same write transaction as a paper deposit or revision. `controllers/forumController.js` does likewise for thread/reply creation and returns grouped galleries for the views.
- Deleting forum content commits attachment/comment/thread row deletion first, then attempts Blob cleanup. A cleanup failure is logged and does not restore already-deleted database content.

### Forum authorization

- `POST /forum/:id/delete` and `POST /forum/:id/comments/:commentId/delete` require an authenticated session and recheck ownership against persisted database rows.
- A thread or reply author may delete their own content. Persisted `users.is_admin = 1` administrators and `role = 'panel_member'` accounts may moderate any thread or reply; session-supplied role/admin claims are not trusted.
- Deleting a verified-solution reply also clears the parent thread's solved flag. Deleting a thread removes its replies and all associated attachment records.
- To provision an administrator, update the existing account's `is_admin` field through a parameterized database statement. New accounts remain non-admin by default.

No live Turso migration was run as part of this implementation. Run `npm run init-db` only after confirming the configured database target and taking any required backup.
