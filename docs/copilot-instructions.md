Here is the **complete, unified, end-to-end GitHub Copilot Prompt Suite** that consolidates every single requirement from your architectural blueprint, domain mechanics, visual aesthetic, and PSHS/Olympiad taxonomies into one chronological build pipeline.

---

### Master System Instruction (Save as `.github/copilot-instructions.md`)

Save this file in your project root first so GitHub Copilot enforces all technical, visual, and domain constraints across every step:

```markdown
# Master Project Context & Architectural Guardrails
We are building an open-access **Academic & Olympiad Reviewer Repository (HAL-Inria style) + Collaborative Problem-Solving Forum (AoPS style)** for PSHS-MC students.

## 1. Locked Technical Stack & Architecture
- **Stack:** Node.js, Express.js, EJS (Server-Side Rendered MPA), Bulma CSS, Vanilla JS (ES6+), `@libsql/client` with parameterized `execute` calls, `express-session`, Multer memory storage, and Vercel Blob.
- **Forbidden Tools:** DO NOT use React, Vue, Angular, Tailwind CSS, ORMs (Prisma/Sequelize), JWTs, Docker, or TypeScript.
- **Folder Architecture (MVC-Lite):** `config/`, `db/`, `middleware/`, `utils/`, `routes/`, `controllers/`, `views/` (`partials/`), and `public/` (`css/`, `js/`). New user uploads use Vercel Blob; `/uploads/` is retained only for legacy local files.
- **Validation:** Use manual `if/else` server-side validation (`middleware/validate.js`), never Zod/Joi.

## 2. Visual Identity & UI Requirements
- **Aesthetic:** Modern academic journal with classical **Empire style architecture** (symmetrical headers, subtle double-rule borders, and the inline column/laurel emblem) paired with clean technical minimalism.
- **Typography:** Traditional academic serif headings (`Merriweather` / `Source Serif 4`), minimalist sans-serif UI (`Inter`), and monospace code/LaTeX (`JetBrains Mono`).
- **Theme:** Toggleable **Light Mode** (warm archival paper `#FAF8F5`, deep slate ink `#1E293B`, antique gold `#9A7B2C`) and **Dark Mode** (obsidian slate `#0F172A`, soft cream text `#F1F5F9`, muted brass `#D4AF37`) persisted in `localStorage`.
- **Branding:** The platform is La Codex Agham, governed by the Kamay Agenda. Use the existing column/laurel SVG as the La Codex Agham emblem. Preserve PSHS-MC references where they describe the scholar community, curriculum, or training groups.

## 3. Domain Mechanics: Reviewer Database, Peer Review & Panel Governance
- **Open Upload + Anonymity:** Anyone may upload reviewers or post forum comments freely. Both uploaders and commenters have an **Anonymous Toggle** (`Anonymous Scholar #XXXX`) that hides their identity publicly while privately linking their `author_id` in SQLite for moderation, revision rights, and point accumulation.
- **Two Reviewer Tracks (`config/taxonomy.js`):**
  1. `academic` (General public/batch consumption): Consolidated **PSHS Grades 7–10 Curriculum** (14 unified subjects, not split by year): `Integrated Science`, `Biology`, `Chemistry`, `Physics`, `Earth Science`, `Mathematics`, `Statistics & Probability`, `Computer Science`, `STEM Research`, `Art, Design, and Technology (ADTech)`, `English`, `Filipino`, `Social Science`, `Values Education & PEHM`.
  2. `olympiad` (Batch specialization): All **14 International Olympiads** (excluding Philosophy): `IMO` (MTP), `IPhO` (TrOPhy), `IChO`, `IOI` (NOI.PH), `IBO` (Jr. Team Bio), `IAO` (AstroPhy), `IOAA` (AstroPhy), `IJSO`, `IESO`, `IOAI` (AI/WebDev), `iGeo`, `IOL`, `IHO`, `IEO`.
- **Three Material Categories & Reviewer-Maker Point Weights (Upon Panel Qualification):**
  - `self_written_material` -> **15 pts**
  - `self_written_exam` -> **25 pts**
  - `solution_key` -> **10 pts**
- **Peer Review & Revision Loop:**
  - Any user (except the author) may submit a structured peer review (`positive` or `needs_revision`).
  - **Negative Peer-Review Rule:** Net-negative peer reviews (or >= 2 `needs_revision` verdicts) automatically set `review_status = 'needs_revision'`, suspending qualification/points until the author submits a revised version.
  - **Proofreader Economy (Stark Distinction):** Verified helpful peer reviews award **2 pts** to the proofreader on a slower-progressing title ladder with smaller perks than Reviewer-Makers.
- **Panel Committee Qualification:**
  - Hand-picked committee members (`role = 'panel_member'`, tagged with org/elective affiliations like `MTP`, `TrOPhy`, `Jr. Team Bio`, `DiscMath`, `AstroPhy`, `WebDev`) evaluate reviewers against a high-standard rubric (avg >= 4.0/5.0) **AND** verify net-positive community peer reviews before granting `qualified` status.

```

---

## Step-by-Step Copilot Prompts (Chronological Build Order)

### Step 1: Foundation, Taxonomy & Relational Database

#### Prompt 1.1 — Canonical Taxonomy Configuration (`config/taxonomy.js`)

> **Target File:** `config/taxonomy.js`
> **Prompt:**
> "Create `config/taxonomy.js` exporting three constants:
> 1. `ACADEMIC_SUBJECTS`: Array of the 14 consolidated PSHS Grades 7–10 subjects (`Integrated Science`, `Biology`, `Chemistry`, `Physics`, `Earth Science`, `Mathematics`, `Statistics & Probability`, `Computer Science`, `STEM Research`, `Art, Design, and Technology (ADTech)`, `English`, `Filipino`, `Social Science`, `Values Education & PEHM`).
> 2. `INTERNATIONAL_OLYMPIADS`: Array of objects `{ code, name, localOrg }` for all 14 International Olympiads excluding Philosophy (`IMO`, `IPhO`, `IChO`, `IOI`, `IBO`, `IAO`, `IOAA`, `IJSO`, `IESO`, `IOAI`, `iGeo`, `IOL`, `IHO`, `IEO`), mapped to local PSHS training groups (`MTP`, `TrOPhy`, `Jr. Team Bio`, `AstroPhy`, etc.).
> 3. `MATERIAL_CATEGORIES`: Object mapping `self_written_material` (`15` pts), `self_written_exam` (`25` pts), and `solution_key` (`10` pts) with human-readable labels."
> 
> 

#### Prompt 1.2 — Relational SQLite Schema & Seed Data (`db/init.js`)

> **Target File:** `db/init.js`
> **Prompt:**
> "Write `db/init.js` using `@libsql/client` with foreign keys enabled to create and seed the local SQLite database or configured Turso database:
> 1. **Tables:**
> * `users`: `(id, username, display_name, email, password_hash, batch_year, affiliation, org_tags, cv_bio, role, maker_points, proofreader_points, current_maker_title, current_proofreader_title, created_at)`
> * `papers` (Reviewers): `(id, author_id, title, abstract, body_markdown, track, category, discipline, file_path, file_type, media_path, media_type, thumbnail_path, review_status, panel_notes, revision_count, is_anonymous, anon_alias, created_at)`
> * `peer_reviews`: `(id, paper_id, reviewer_id, verdict, rubric_accuracy, rubric_clarity, feedback_markdown, is_helpful_verified, is_anonymous, anon_alias, created_at)`
> * `panel_evaluations`: `(id, paper_id, panelist_id, org_affiliation, score_rigor, score_clarity, score_originality, decision, remarks, evaluated_at)`
> * `threads`: `(id, author_id, title, body_markdown, discipline, is_solved, is_anonymous, anon_alias, created_at)`
> * `comments`: `(id, author_id, paper_id, thread_id, body_markdown, is_verified_solution, is_anonymous, anon_alias, created_at)`
> * `titles_catalog`: `(id, track_type, min_points, title_name, perks_description, badge_motif)`
> 
> 
> 2. **Seed Data:**
> * Populate `titles_catalog` with two distinct ladders: `'maker'` (e.g., `Novice Scribe` at 10 pts, `Archival Fellow` at 40 pts, `Laureate Compiler` at 100 pts, `Grandmaster Polymath` at 200 pts with high-prestige perks) and `'proofreader'` (slower ladder with modest perks: `Junior Errata Reader` at 20 pts, `Associate Copyeditor` at 60 pts, `Senior Referee` at 150 pts).
> * Seed sample PSHS-MC students, a Panel Committee member (`role = 'panel_member'`, `org_tags = 'MTP, TrOPhy, DiscMath'`), sample `academic` and `olympiad` reviewers in `qualified`, `pending_panel`, and `needs_revision` statuses, and sample forum threads."
> 
> 
> 
> 

#### Prompt 1.3 — Server Bootstrap & Manual Validation (`middleware/validate.js` & `app.js`)

> **Target Files:** `middleware/validate.js`, `app.js`
> **Prompt:**
> "Create `middleware/validate.js` and `app.js` using Express, EJS, `express-session`, and the shared `@libsql/client` database connection:
> 1. In `middleware/validate.js`, write manual `if/else` validators (`validatePaperDeposit`, `validatePeerReview`, `validatePanelEvaluation`, `validateThreadOrComment`) checking against `ACADEMIC_SUBJECTS`, `INTERNATIONAL_OLYMPIADS`, and `MATERIAL_CATEGORIES` from `config/taxonomy.js`.
> 2. In `app.js`, serve `public/` assets and legacy `/uploads/` files, configure session middleware, and global `res.locals` exposing `archiveName = 'La Codex Agham'`, `institutionName = 'the Kamay Agenda'`, `currentUser`, `academicSubjects`, `olympiads`, and `materialCategories`. Mount placeholder/modular routes for `/`, `/papers`, `/panel`, `/forum`, `/scholar`, and `/auth`."
> 
> 

---

### Step 2: Empire Style Aesthetic, Theme Engine & Master Layouts

#### Prompt 2.1 — Empire Journal CSS & Toggleable Theme (`public/css/empire-theme.css`)

> **Target File:** `public/css/empire-theme.css`
> **Prompt:**
> "Create `public/css/empire-theme.css` layered on top of Bulma CSS (no Tailwind):
> 1. **Toggleable Light/Dark CSS Variables (`:root` and `[data-theme="dark"]`):**
> * Light Mode: Warm paper background (`#FAF8F5`), crisp card surface (`#FFFFFF`), deep slate ink (`#1E293B`), muted metadata (`#475569`), antique gold accent (`#9A7B2C`), double-rule borders (`#CBD5E1`).
> * Dark Mode: Obsidian slate background (`#0F172A`), charcoal card (`#1E293B`), soft cream text (`#F1F5F9`), silver metadata (`#94A3B8`), muted brass accent (`#D4AF37`), border (`#334155`).
> 
> 
> 2. **Empire Architecture & Typography:** Style headings with `Merriweather`/`Source Serif 4`, UI controls with `Inter`, and math/code with `JetBrains Mono`. Add `.empire-header`, `.empire-card`, and `.empire-double-rule` classes with classical symmetry and double borders.
> 3. **Domain Seals & Status Banners:** Add distinct styles for `.badge-academic`, `.badge-olympiad` (gold/crimson laurel border), `.status-qualified`, `.status-pending`, `.status-revision` (crimson revision banner), `.crest-panel-member`, `.ladder-maker` (prominent), and `.ladder-proofreader` (subdued).
> 4. **Print Styles (`@media print`):** Hide navigation, toolbars, and sidebars so the centered Google Docs sheet prints cleanly as a PDF."
> 
> 

#### Prompt 2.2 — Master EJS Layout Partials (`views/partials/`)

> **Target Files:** `views/partials/head.ejs`, `views/partials/navbar.ejs`, `views/partials/footer.ejs`
> **Prompt:**
> "Build the three reusable EJS partials in `views/partials/`:
> 1. `head.ejs`: Responsive meta tags, Bulma CSS, `/css/empire-theme.css`, Google Fonts, KaTeX auto-render (`$...$` and `$$...$$`), and an immediate inline `<script>` that sets `data-theme` from `localStorage.getItem('theme')` before paint.
> 2. `navbar.ejs`: Symmetrical Empire navbar featuring the La Codex Agham emblem and platform name, navigation links (`Archive`, `Academic (G7–10)`, `Olympiads`, `Problem Forum`, `Upload Reviewer`), a conditional `Panel Docket` link for `role === 'panel_member'`, the Light/Dark toggle button (`#theme-toggle`), and user profile/auth links.
> 3. `footer.ejs`: Governing institution name (the Kamay Agenda), point-system and qualification legend, and `/js/app-client.js` script import."
> 
> 

---

### Step 3: Client-Side Interactivity & Google Docs-Style Composer

#### Prompt 3.1 — Client Controller & Tabbed Navigation (`public/js/app-client.js`)

> **Target File:** `public/js/app-client.js`
> **Prompt:**
> "Write `public/js/app-client.js` in Vanilla ES6+ JavaScript:
> 1. Toggle `data-theme` (`light`/`dark`) via `#theme-toggle`, saving to `localStorage`.
> 2. Implement instant tab switching (`[data-tab-target]` and `.tab-panel`) for `/papers/:id` (`Manuscript & Media` | `Community Peer Reviews` | `Panel Rubric & Evaluation` | `Citations & Downloads`).
> 3. Implement one-click BibTeX/APA citation copy buttons with clipboard feedback and automatic KaTeX math rendering."
> 
> 

#### Prompt 3.2 — Google Docs-Style Composer & Track Switcher (`views/compose.ejs` & `public/js/editor.js`)

> **Target Files:** `views/compose.ejs`, `public/js/editor.js`
> **Prompt:**
> "Build `views/compose.ejs` and `public/js/editor.js` styled like a centered Google Docs paper sheet:
> 1. **Track & Category Controls:**
> * Radio/tab selector for **Academic Reviewer (PSHS G7–10)** vs. **Olympiad Reviewer (International Olympiads)** that dynamically swaps the `discipline` `<select>` options between the 14 consolidated subjects and the 14 International Olympiads (showing `[CODE] — [Full Name] ([Local Org])`).
> * Category selector (`Self-Written Material — 15 pts`, `Self-Written Exam Set — 25 pts`, `Solution Key — 10 pts`) with a live point badge preview.
> 
> 
> 2. **Google Docs Sheet & Toolbar:** Centered `816px`-wide elevated `.docs-paper-sheet` with a sticky top formatting toolbar (`H1`, `H2`, `Bold`, `Italic`, `Bullet List`, `Inline Math $...$`, `Block Math $$...$$`, `Problem/Proof Box`), a `Write / Live Preview` toggle (rendering Markdown + KaTeX), and a `Compile / Print PDF` button (`window.print()`).
> 3. **Multi-Format Upload & Anonymity:** File inputs (`enctype="multipart/form-data"`) for `document_file` (`.pdf, .docx, .md, .txt`), `media_file` (`.mp4, .webm, .mp3, .wav`), and `thumbnail_file` (`.jpg, .png, .webp`) with live image preview, plus an `'Upload Anonymously'` checkbox explaining that points/titles still accrue privately to the author upon qualification."
> 
> 

---

### Step 4: Backend Pipelines (Repository, Peer Review, Panel & Forum)

#### Prompt 4.1 — Reviewer Upload, Peer Review & Revision Lifecycle (`routes/papers.js`, `controllers/paperController.js`, `views/paper-detail.ejs`)

> **Target Files:** `routes/papers.js`, `controllers/paperController.js`, `views/paper-detail.ejs`
> **Prompt:**
> "Create `routes/papers.js`, `controllers/paperController.js`, and `views/paper-detail.ejs` using Multer memory storage, Vercel Blob, parameterized `@libsql/client` queries, and `middleware/validate.js`:
> 1. `GET /compose` & `POST /papers`: Upload files to Vercel Blob and persist their public URLs. If `is_anonymous` is checked, assign `Anonymous Scholar #XXXX`. Insert into `papers` with `review_status = 'pending_panel'`.
> 2. `POST /papers/:id/peer-review`: Allow any logged-in user (except the paper's author) to submit a peer review (`positive` or `needs_revision`, accuracy/clarity 1–5, `feedback_markdown`, and `is_anonymous` toggle). If net peer reviews turn negative (or `needs_revision >= 2`), automatically update `papers.review_status = 'needs_revision'`.
> 3. `POST /papers/:id/revise`: Allow the original author (matching `req.session.user.id === paper.author_id`, even for anonymous uploads) to upload a revised version, incrementing `revision_count` and resetting `review_status = 'pending_panel'`.
> 4. `views/paper-detail.ejs`: Render the Empire header, track/category seals, status alert banner (including a `'Revision Requested by Peers'` notice and author re-upload drawer when `needs_revision`), embedded PDF/video/audio player, and the 4-tab view (`Manuscript & Media`, `Community Peer Reviews`, `Panel Rubric & Evaluation`, `Citations & Downloads`)."
> 
> 

#### Prompt 4.2 — Panel Committee Qualification & Dual-Ladder Points Engine (`utils/pointsEngine.js`, `routes/panel.js`, `controllers/panelController.js`, `views/panel-docket.ejs`)

> **Target Files:** `utils/pointsEngine.js`, `routes/panel.js`, `controllers/panelController.js`, `views/panel-docket.ejs`
> **Prompt:**
> "Build the Panel Committee qualification system and dual-ladder points engine:
> 1. `utils/pointsEngine.js`: Export `recalculateUserStanding(db, userId)` using prepared statements to sum points from `qualified` papers (`15` / `25` / `10` pts) into `maker_points` and verified helpful peer reviews (`2` pts each) into `proofreader_points`, updating `current_maker_title` and `current_proofreader_title` from `titles_catalog`.
> 2. `routes/panel.js` & `controllers/panelController.js`: Restrict access to `req.session.user.role === 'panel_member'`.
> * `GET /panel`: Display pending reviewers filterable by Olympiad code (`IMO`, `IPhO`, etc.) or PSHS G7–10 subject, showing live positive vs. `needs_revision` peer-review tallies.
> * `POST /panel/evaluate/:paperId`: Enforce the **Dual-Factor Qualification Rule** via manual `if/else`: a panelist can only approve `'qualified'` if rubric scores average >= `4.0/5.0` **AND** community peer reviews are net-positive (`positive_count > revision_count` and `positive_count >= 1`). Otherwise, require `'needs_revision'` with panel remarks. Upon `'qualified'`, mark positive peer reviews `is_helpful_verified = 1` and recalculate standings for the author and proofreaders.
> 
> 
> 3. `views/panel-docket.ejs`: Render the committee review desk with org tags (`MTP`, `TrOPhy`, `Jr. Team Bio`, `DiscMath`, `AstroPhy`, `WebDev`), rubric sliders, and peer-review consensus indicators."
> 
> 

#### Prompt 4.3 — Search-First Homepage & Dedicated Discipline Forum (`controllers/homeController.js`, `views/index.ejs`, `routes/forum.js`, `controllers/forumController.js`, `views/forum.ejs`, `views/thread-detail.ejs`)

> **Target Files:** `controllers/homeController.js`, `views/index.ejs`, `routes/forum.js`, `controllers/forumController.js`, `views/forum.ejs`, `views/thread-detail.ejs`
> **Prompt:**
> "Build the Search-First Homepage and standalone AoPS-style Discipline Forum:
> 1. `controllers/homeController.js` & `views/index.ejs` (`GET /`): Prominent Empire search bar with filters for `All`, `Academic Track (G7–10)`, `Olympiad Track`, `Needs Peer Review`, and a grouped `<select>` covering all 14 PSHS subjects and 14 International Olympiads. Render a unified **Hybrid Live Stream** mixing reviewer cards (showing thumbnails, track/category badges, point values, and status stamps) with active problem-solving threads.
> 2. `routes/forum.js`, `controllers/forumController.js`, `views/forum.ejs`, & `views/thread-detail.ejs` (`/forum`): Display two directory grids at the top (`PSHS Core & Advancement Subjects` and `International Olympiad Training Boards`), a `'New Problem Thread'` form with an `is_anonymous` toggle, and threaded LaTeX discussions where thread authors can mark verified solutions."
> 
> 

---

### Step 5: Session Auth, Anonymity Guardrails & Hybrid CV/Badges Profile

#### Prompt 5.1 — Session Auth & Scholarly Anonymity Guard (`utils/anonymizer.js`, `routes/auth.js`, `controllers/authController.js`, `views/auth.ejs`)

> **Target Files:** `utils/anonymizer.js`, `routes/auth.js`, `controllers/authController.js`, `views/auth.ejs`
> **Prompt:**
> "Implement session authentication and identity masking using Node's built-in `crypto.scryptSync` and `express-session`:
> 1. `utils/anonymizer.js`: Export `generateAnonAlias()` (`Anonymous Scholar #XXXX`) and `sanitizePublicAuthor(record)` which strips `author_id`, `username`, and `display_name` from any paper, peer review, thread, or comment where `is_anonymous === 1`.
> 2. `routes/auth.js`, `controllers/authController.js`, & `views/auth.ejs`: Build `GET/POST /login`, `GET/POST /register` (capturing PSHS-MC batch year and optional org tags), and `POST /logout` with manual `if/else` validation."
> 
> 

#### Prompt 5.2 — Hybrid Academic CV, Dual-Ladder Titles & Committee Profile (`routes/profile.js`, `controllers/profileController.js`, `views/profile.ejs`)

> **Target Files:** `routes/profile.js`, `controllers/profileController.js`, `views/profile.ejs`
> **Prompt:**
> "Build `routes/profile.js`, `controllers/profileController.js`, and `views/profile.ejs` (`GET /scholar/:username`):
> 1. **Left Column (Formal Academic CV & Committee Crest):** Display scholar name, batch year, **Panel Committee Crest** (if `role === 'panel_member'`, rendering org badges like `MTP`, `TrOPhy`, `Jr. Team Bio`, `DiscMath`, `AstroPhy`, `WebDev`), editable research bio, and separate chronological publication lists for **Qualified Academic Reviewers** and **Qualified Olympiad Reviewers** (never exposing anonymous uploads publicly, while privately displaying non-anonymous `needs_revision` drafts to the profile owner).
> 2. **Right Column (Tiered Titles & Stark Distinction):**
> * **Primary Showcase — Reviewer-Maker Standing:** Large Empire crest displaying `current_maker_title`, `maker_points` progress bar to the next tier in `titles_catalog`, and unlocked perks.
> * **Secondary Showcase — Proofreader Standing:** Distinct, smaller panel displaying `current_proofreader_title`, `proofreader_points` (`2 pts` per verified review), and proofreader perks.
> * **Problem-Solving Prestige:** Count of verified AoPS forum solutions and recent non-anonymous forum activity."
> 
> 
> 
> 

---

### Execution Checklist

1. Save the **Master System Instruction** as `.github/copilot-instructions.md`.
2. Execute **Prompts 1.1 → 1.3**, then run `npm install && npm run init-db`.
3. Execute **Prompts 2.1 → 5.2** sequentially in Copilot Edits, verifying each route in `npm run dev` as you go.