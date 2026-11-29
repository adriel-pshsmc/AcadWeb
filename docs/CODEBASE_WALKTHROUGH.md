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
| 1–21 | Runtime imports, taxonomy imports, and default `db/archive.db` path |
| 23–160 | `SCHEMA_STATEMENTS` — prepared DDL definitions for all database tables |
| 25–41 | `users` table: account, role, affiliation, profile, and separate point totals |
| 44–68 | `papers` table: track/category, archive metadata, review state, files, and anonymity |
| 72–85 | `peer_reviews` table: verdict, rubric scores, feedback, and verified-helpful flag |
| 89–101 | `panel_evaluations` table: committee rubric, decision, affiliation, and remarks |
| 104–114 | `threads` table: standalone discipline discussions and solved/anonymity state |
| 117–129 | `comments` table: paper or thread reply, with exactly one target required |
| 133–142 | `titles_catalog` table: separate maker and proofreader thresholds |
| 145–151 | `badges` table: reusable badge metadata |
| 154–160 | `user_badges` table: unique user/badge awards |
| 164–247 | `prepareSeedStatements(db)` — prepared statements for every seed lookup and write |
| 250–301 | `SAMPLE_USERS` — non-login demo scholar and panel-member records |
| 305–313 | `SAMPLE_TITLES` — maker and proofreader title thresholds/perks |
| 316–320 | `SAMPLE_BADGES` — badge catalog examples |
| 324–409 | `SAMPLE_PAPERS` — both tracks across qualified, pending, and revision states |
| 413–424 | `SAMPLE_PEER_REVIEWS` — positive, pending, and revision-requesting feedback examples |
| 428–431 | `SAMPLE_PANEL_EVALUATIONS` — qualifying committee evaluations |
| 434–462 | `SAMPLE_THREADS` — standalone forum examples |
| 466–494 | `SAMPLE_COMMENTS` — paper discussion and thread replies/verified solution |
| 497–501 | `SAMPLE_USER_BADGES` — example user-to-badge awards |
| 505–512 | `requireUserId(statements, username)` — resolves a sample user or throws |
| 514–522 | `requirePaperId(statements, paperIds, paperKey)` — resolves a seeded paper or throws |
| 524–544 | `validateSeedTaxonomy()` — checks sample disciplines and categories against `config/taxonomy.js` |
| 546–666 | `seedDatabase(db)` — inserts demo records in foreign-key dependency order |
| 668–693 | `initializeDatabase(databasePath)` — enables foreign keys and creates/seeds the DB in a transaction |
| 697–700 | Direct-execution guard — initializes the default database and reports its path |
| 704–706 | `module.exports` — exports `initializeDatabase` for setup scripts and tests |

#### Purpose & Data Flow

- Running `node db/init.js` creates `db/archive.db`; importing the module does not initialize a database as a side effect. Callers may pass a different file path or `:memory:` to `initializeDatabase`.
- `initializeDatabase` enables SQLite foreign-key enforcement, creates each table with a prepared DDL statement, and runs all sample inserts in one transaction. If a schema or seed operation fails, the transaction is rolled back and the error propagates.
- `prepareSeedStatements` prepares parameterized SQL once. Seed values are passed as bindings; no seed data is interpolated into SQL.
- Seed user and badge inserts are repeat-safe. Seed papers, threads, and comments are checked by stable author/title or body/target combinations; unique constraints protect reviews, evaluations, titles, and badge awards.
- `seedDatabase` inserts parent rows before dependent rows, resolves actual database IDs by unique usernames/titles, and throws explicitly if a required seed row cannot be resolved.
- `validateSeedTaxonomy` prevents sample paper disciplines/categories from drifting away from `config/taxonomy.js`.
- The sample users have `NULL` password hashes and are not usable as login accounts. Qualified sample papers have positive community feedback and qualifying panel scores; pending and needs-revision examples remain available for lifecycle display.

#### Governance/Guardrail Verification

- `PRAGMA foreign_keys = ON` is set before schema/seed work; user, paper, review, panel, thread, comment, title, and badge relations use foreign keys.
- Database reads and writes in the seed pipeline use prepared statements. `better-sqlite3`'s `pragma` API configures SQLite pragmas; no request-provided values are accepted by this initializer.
- Table checks constrain role, track, category, verdict, status, point ranges, rubric ranges, boolean flags, and valid comment target shape.
- Sample author, reviewer, panelist, and comment identities are stored privately by foreign-key ID. Anonymous sample rows carry a public alias; public masking remains a responsibility of controllers/views and is not implemented by database initialization.
- The seed data does not implement manual request validation, peer-review status transitions, qualification decisions, point calculation, or title advancement. Those remain application/controller and points-engine responsibilities.
- Maker/proofreader point columns begin at zero; the seeded title catalog preserves distinct thresholds and perks. Actual maker points must only be granted after qualification, and proofreader points only for verified helpful reviews.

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
| 165–204 | `validatePanelEvaluation(req, res, next)` — validates rubric scores, decision, and revision remarks |
| 208–235 | `getCommentTargets(req, body)` — resolves comment targets from form fields and route params |
| 239–290 | `validateThreadOrComment(req, res, next)` — validates thread content/discipline or a single comment target |
| 293–299 | `module.exports` — exposes the route middleware functions |

#### Purpose & Data Flow

- Route handlers pass parsed request bodies through the relevant validator before reaching controllers.
- Multipart deposit routes must run Multer before `validatePaperDeposit`; the global parsers intentionally handle only URL-encoded and JSON bodies.
- Paper validation restricts academic disciplines to `ACADEMIC_SUBJECTS`, Olympiad disciplines to configured Olympiad codes, and categories to keys in `MATERIAL_CATEGORIES`.
- Peer-review and panel scores accept integer values from 1 through 5. Verdicts and decisions are restricted to the domain's supported values.
- Revision validation accepts an optional text body (up to 1,000,000 characters); the paper controller additionally requires revised text or a replacement document/media file.
- Thread validation uses the canonical academic and Olympiad taxonomies. Comment requests must resolve to exactly one positive integer paper or thread ID; the controller verifies that target exists.
- Anonymous checkbox values are normalized to a boolean in `req.body.is_anonymous`, so downstream persistence does not have to interpret browser checkbox strings.
- Invalid submissions receive HTTP 400 JSON with a field-oriented `errors` array. Valid submissions receive `req.validationErrors = []` and continue with `next()`.

#### Governance/Guardrail Verification

- All request checks use explicit manual `if/else` logic; no Joi, Zod, or other schema-validation package is used.
- No SQL is executed by middleware. Controllers remain responsible for prepared statements, authentication/authorization, target existence, and persisted records.
- `validatePanelEvaluation` validates data shape only. The panel controller must still enforce the rubric average and net-positive peer-review consensus before qualification.
- The validators normalize anonymity choices but do not mask author fields in responses; public identity masking belongs to the controller/view output path.
- Peer-review ownership, duplicate reviews, `panel_member` role checks, review-state transitions, and point/title calculations are not decided from untrusted form data here.

### `app.js`

#### Line Range & Signature

| Lines | Function / signature |
|---|---|
| 1–20 | Runtime dependencies, papers-router import, and taxonomy imports |
| 22–28 | Database path check, `better-sqlite3` connection, and foreign-key activation |
| 32–42 | Session-secret configuration; production requires a configured secret |
| 45–48 | Express app creation, EJS setup, and shared `app.locals.db` |
| 52–57 | Static public/upload directories and URL-encoded/JSON parsers |
| 61–72 | `express-session` cookie and session middleware configuration |
| 75–83 | Global `res.locals` branding, current user, and taxonomy values |
| 86–94 | `createPlaceholderRouter(routeName)` — returns explicit 501 responses |
| 98–104 | `routeMounts` list for paper fallback and remaining placeholder areas |
| 107 | Mount of the functional papers router |
| 109–111 | Loop mounting the modular feature placeholders |
| 114–116 | Exact `/` placeholder |
| 119–121 | Catch-all 404 response |
| 125–134 | Direct-execution guard and port validation/listen |
| 137–140 | `module.exports` — exposes the Express app and SQLite connection |

#### Purpose & Data Flow

- `app.js` opens the database initialized by `db/init.js` and fails with setup guidance if the database file is absent.
- Express uses EJS as its view engine, serves `public/` and `/uploads`, and parses standard form/JSON bodies before route middleware.
- Session identity flows from `req.session.user` into `res.locals.currentUser`. Branding is kept as `[ARCHIVE_NAME]` and `[INSTITUTION_NAME]`; taxonomy values are made available to every EJS response.
- `routes/papers.js` is mounted before placeholders and provides `/compose`, `/papers`, `/papers/:id`, peer-review, and revision handlers. Other modular placeholders remain HTTP 501.
- `app.locals.db` exposes the single SQLite connection to route modules. The app module exports the app and connection without starting a listener when required by tests.

#### Governance/Guardrail Verification

- SQLite foreign-key enforcement is enabled on the application connection.
- Production startup rejects missing or short `SESSION_SECRET` values. Local development uses a randomly generated process-only secret and logs a warning rather than embedding a reusable secret in source.
- The built-in `express-session` MemoryStore is explicitly marked as scaffold-only and must be replaced with a persistent store before multi-process deployment.
- Paper lifecycle routes use session identity and controller checks; the remaining placeholders do not perform writes, and unknown paths return 404.
- Uploads are stored under the three configured directories with randomized names and constrained file fields/types. Panel qualification and point awards remain outside this controller.
- No session identity is rendered directly by this bootstrap beyond the `currentUser` local. Anonymous masking remains an output-layer responsibility.

### Runtime Dependency and Ignore Files

#### Line Range & Signature

| File and lines | Purpose |
|---|---|
| `package.json` 1–13 | Defines `npm run dev`, `npm run init-db`, and the runtime dependencies |
| `package-lock.json` 1–1080 | Pins the resolved npm dependency tree for repeatable installation; no functions |
| `.gitignore` 1–2 | Excludes installed `node_modules/` contents from source changes |

#### Purpose & Data Flow

- `package.json` is the direct dependency manifest used by npm; `package-lock.json` records exact transitive resolutions.
- `npm run dev` starts `app.js`, which listens on `PORT` or defaults to port `3000`.
- `npm run init-db` runs `db/init.js` to create the schema and seed repeat-safe sample records in `db/archive.db`.
- `node_modules/` is generated from those manifests and is not source-controlled.

#### Governance/Guardrail Verification

- Runtime dependencies include the locked Express/EJS/session/SQLite stack and Multer for multipart file parsing.
- No forbidden framework, ORM, schema-validation library, JWT, or container dependency is introduced.

## Prompt 2.1 — Empire Journal Theme

### `public/css/empire-theme.css`

#### Line Range & Signature

| Lines | Styling block |
|---|---|
| 1 | Load-order contract: include Bulma before this theme stylesheet |
| 3–48 | `:root` and `[data-theme="dark"]` — light/dark palette, semantic colors, shadows, and font tokens |
| 50–108 | Global document and Bulma component defaults, links, input surfaces, and focus treatment |
| 110–167 | Fluid academic heading scale, Inter UI controls, and JetBrains Mono code/math styling |
| 169–198 | `.empire-header` and sub-elements — symmetrical seal/title/institution layout |
| 201–225 | `.empire-navbar` — theme-aware Bulma navbar surfaces, links, hover, and burger bars |
| 228–245 | `.empire-double-rule`, `.empire-card`, and card-heading framing |
| 247–299 | `.badge-academic`, `.badge-olympiad`, and qualified/pending/revision status banners |
| 301–332 | `.crest-panel-member`, prominent `.ladder-maker`, and subdued `.ladder-proofreader` |
| 334–355 | Centered `.docs-paper-sheet` and shared editor toolbar layout |
| 357–515 | Composer-specific sheet controls, sticky toolbar, Markdown preview, math, problem/proof boxes, thumbnail preview, and filter pills |
| 518–520 | `.tab-panel[hidden]` — ensure Bulma display rules do not reveal inactive tab panels |
| 522–643 | Paper-detail header, tabs, media players, review cards, and revision drawer styling |
| 645–709 | `@media screen and (max-width: 768px)` — narrow-screen header, editor, filters, and tables |
| 710–810 | `@media print` — print palette, composer metadata/manuscript layout, and removal of navigation, controls, sidebars, and sheet chrome |

#### Purpose & Data Flow

- Bulma supplies the base component system; this stylesheet is loaded afterward to apply the archive's Empire journal visual identity.
- The default `:root` tokens implement warm paper `#FAF8F5`, slate ink `#1E293B`, and antique gold `#9A7B2C`. `[data-theme="dark"]` switches to obsidian `#0F172A`, cream `#F1F5F9`, and brass `#D4AF37`.
- Heading sizes use `clamp()` so serif titles scale between phone and desktop widths. Inter is reserved for controls and UI, while JetBrains Mono styles mathematical and code content.
- Empire header/card/rule classes provide symmetrical framing and double-rule borders. Track seals, review statuses, panel crests, and the two contribution ladders each have distinct visual treatments.
- The mobile breakpoint adjusts header alignment, editor width, toolbar controls, filters, and table overflow for screens at or below 768px.
- Paper-detail rules keep the tab controls scrollable, media frames responsive, and review/citation sections readable in both theme palettes.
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
| 1–15 | Bulma navbar brand, `[INSTITUTION_SEAL_SVG]` geometric placeholder, and `[ARCHIVE_NAME]` |
| 17–29 | Mobile `.navbar-burger`, required ARIA attributes, keyboard focus, and its three bars |
| 31–44 | Archive, academic, Olympiad, forum, upload, and conditional panel links |
| 46–72 | Theme toggle and session-dependent scholar/sign-in/register/sign-out controls |
| 75–99 | Vanilla JS burger listener — toggles Bulma active classes and `aria-expanded` |

#### Purpose & Data Flow

- `archiveName` and `currentUser` come from the global `res.locals` middleware in `app.js`.
- The panel docket appears only when `currentUser.role === 'panel_member'`; profile and sign-out controls appear only for a signed-in user.
- The burger listener resolves `data-target="mainNavbar"`, toggles the menu and button `.is-active` classes, and synchronizes its accessible expanded state.
- The burger also supports Enter and Space keyboard activation, matching its button role.
- The inline SVG is generic column/laurel geometry titled with `[INSTITUTION_SEAL_SVG]`; it is a replaceable visual placeholder, not an institution-specific seal.

#### Governance/Guardrail Verification

- EJS escapes archive/user text in HTML output; the username is URL-encoded for the profile path.
- Panel visibility is a presentation condition only; `/panel` authorization remains a server-side route/controller responsibility.
- The client listener changes DOM state only and does not grant authorization or mutate server data.

### `views/partials/footer.ejs`

#### Line Range & Signature

| Lines | Template block |
|---|---|
| 1–9 | Responsive Bulma footer columns and `[INSTITUTION_NAME]` identity |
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
| 1–15 | Imports Multer, validation middleware, and paper controller |
| 17–49 | Fixed upload root and allowed document/media/thumbnail MIME-extension pairs |
| 52–59 | Create `uploads/docs/`, `uploads/media/`, and `uploads/thumbnails/` |
| 62–75 | `multer.diskStorage` — stores UUID filenames in the field-specific directory |
| 78–91 | Multer file/field limits and upload-type filtering |
| 94–121 | `acceptPaperFiles(req, res, next)` — accepts known fields and returns controlled upload errors |
| 124–131 | `requireAuthenticatedUser(req, res, next)` — requires an integer user id in the session |
| 134–142 | `validateAndDiscardFiles(validator)` — cleans newly stored files when metadata validation fails |
| 145–167 | GET `/compose`, POST `/papers`, GET `/papers/:id`, peer-review POST, and revision POST |
| 169 | Router export |

#### Purpose & Data Flow

- The router is mounted before the remaining route placeholders by `app.js`; it handles the public compose/detail views and all three write endpoints.
- Multer writes randomized filenames to fixed server-side folders. It accepts only the expected form fields and configured extension/MIME combinations, with a 250 MB per-file cap.
- Authentication runs before any multipart parsing for deposits, reviews, and revisions. Manual validators run after Multer has populated `req.body`; rejected metadata triggers removal of the uploaded files.
- Deposit/revision forms use `multipart/form-data`; peer reviews use the normal URL-encoded form parser from `app.js`.

#### Governance/Guardrail Verification

- No client filename is used as a storage path; the extension is retained only after allow-list validation and the basename is generated by `crypto.randomUUID()`.
- The request field, extension, MIME type, file count, part count, and size are constrained before the controller receives files.
- Only authentication is route-wide; author ownership is checked against the database in the revision controller, including for anonymous papers.
- Uploading does not itself qualify a paper or award points.

### `controllers/paperController.js`

#### Line Range & Signature

| Lines | Function / signature |
|---|---|
| 1–11 | Core imports, upload root, and prepared-statement cache |
| 13–101 | `prepareStatements(db)` — static parameterized paper/review/panel/revision SQL |
| 104–109 | `getStatements(db)` — caches prepared statements per database connection |
| 112–128 | `discardUploadedFiles(files)` — removes files from rejected/failed requests |
| 131–150 | `removeStoredFile(relativePath)` — prevents cleanup paths escaping `uploads/` |
| 153–159 | `getDatabase(req)` — resolves the shared SQLite connection |
| 162–169 | `readPaperId(req, res)` — validates route IDs |
| 172–174 | `createAnonymousAlias()` — generates `Anonymous Scholar #XXXX` |
| 177–187 | `getUploadReference(req, fieldName, directory)` — creates relative file references |
| 190–201 | `buildCitations(paper)` — creates BibTeX/APA from public attribution |
| 204–206 | `showCompose(req, res)` — renders the deposit form |
| 209–252 | `createPaper(req, res)` — inserts a pending-panel paper and cleans files on failure |
| 255–290 | `showPaper(req, res)` — loads paper, public review labels, panel records, and permissions |
| 293–346 | `submitPeerReview(req, res)` — inserts one review per user/paper and applies peer thresholds in a transaction |
| 349–421 | `revisePaper(req, res)` — enforces author/status checks, replaces files/text, and resets review status |
| 424–431 | Exported controller handlers and upload cleanup |

#### Purpose & Data Flow

- All SQL is prepared once per SQLite connection and binds request/session values. Deposit inserts `review_status = 'pending_panel'` and links `author_id` privately; anonymity changes only the public alias.
- Peer-review creation rejects the paper author and duplicate reviewers. A transaction counts verdicts and marks `needs_revision` when requests are at least two or exceed positive verdicts.
- Revisions require the exact original `author_id` and `needs_revision` state. A revised manuscript or document/media file is required; the update increments `revision_count`, clears panel notes, and returns status to `pending_panel`.
- Public paper and review queries select `CASE`-masked author labels and omit usernames for anonymous users. The detail view receives only these public display names for attribution.
- Replacement files are removed only after the new database references are saved; failed request uploads are cleaned from their generated paths.

#### Governance/Guardrail Verification

- Peer-review rubric/verdict values are validated before persistence. No client-supplied status, author id, point value, or qualification field is trusted.
- Anonymous uploads/reviews preserve the private foreign-key identity while their public display name is the generated alias.
- Maker/proofreader points are not awarded here; panel evaluation and qualification governance remain separate.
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
- PDF files embed in an iframe; audio/video use native controls and all uploaded documents/media have download links.

#### Governance/Guardrail Verification

- All dynamic text and URLs use escaped EJS output; user manuscript, feedback, and panel remarks are displayed as text, not raw HTML.
- The peer-review form is unavailable to anonymous visitors and paper authors; route/controller checks repeat those restrictions server-side.
- The re-upload form appears only to the original author while status is `needs_revision`; server checks enforce ownership and state independently.
- Status banners contain explicit text as well as color, and tabs support the existing accessible client-side controls.

#### Lifecycle Verification

- An isolated seeded-SQLite integration check exercised multipart anonymous deposit, pending-panel insertion, public alias masking, positive/revision peer-review counts, author and duplicate-review restrictions, author-only revision, and revision-count/status reset.
- JavaScript syntax and EJS rendering checks passed; `npm install` completed with zero reported package vulnerabilities.
