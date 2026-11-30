# La Codex Agham MVP Specification

## 1. Purpose and Scope

La Codex Agham is an open-access academic and Olympiad reviewer repository with a collaborative problem-solving forum for PSHS-MC scholars. The MVP centers on four server-rendered views: a search-first homepage, a paper repository detail page, a reviewer composer, and a dedicated discipline forum.

The archive and forum are complementary:

- **Repository:** deposited academic and Olympiad reviewers, including manuscripts, exams, solution keys, and associated media.
- **Forum:** standalone problem threads and peer discussion that do not require a paper upload.
- **Governance:** community peer review and panel qualification determine reviewer status and maker points. Helpful peer reviews may earn proofreader points.

The platform is named La Codex Agham and is governed by the Kamay Agenda. Its inline column/laurel SVG is the La Codex Agham emblem. PSHS-MC references describe the scholar community and curriculum, not the platform brand.

## 2. Architectural Constraints

- **Runtime and rendering:** Node.js, Express.js, EJS, server-side rendered multi-page application.
- **UI:** Bulma CSS and vanilla JavaScript (ES6+); no React, Vue, Angular, or Tailwind CSS.
- **Persistence and sessions:** `@libsql/client` with parameterized `execute` calls (Turso in production, local SQLite in development), and `express-session`.
- **Uploads:** Multer memory storage with Vercel Blob for document, media, and thumbnail files.
- **Application structure:** MVC-Lite (`config/`, `db/`, `middleware/`, `utils/`, `routes/`, `controllers/`, `views/partials/`, and `public/css/`/`public/js/`).
- **Validation:** manual server-side `if/else` validation in `middleware/validate.js`; do not use Joi, Zod, or other schema-validation libraries.
- **Forbidden:** ORMs, JWTs, Docker, and TypeScript.
- **Theme:** light/dark theme preference is persisted in `localStorage`.

## 3. Domain Rules and Taxonomy

### 3.1 Reviewer tracks

Every repository deposit belongs to one of two tracks:

- **Academic:** the unified PSHS Grades 7–10 subjects: Integrated Science, Biology, Chemistry, Physics, Earth Science, Mathematics, Statistics & Probability, Computer Science, STEM Research, Art, Design, and Technology (ADTech), English, Filipino, Social Science, and Values Education & PEHM.
- **Olympiad:** the 14 supported international Olympiads: IMO, IPhO, IChO, IOI, IBO, IAO, IOAA, IJSO, IESO, IOAI, iGeo, IOL, IHO, and IEO. Display each with its full name and associated local training organization where available.

These canonical values are sourced from `config/taxonomy.js`; views must not invent alternate taxonomy labels.

### 3.2 Deposit categories and points

| Category | Maker points after qualification |
|---|---:|
| `self_written_material` | 15 |
| `self_written_exam` | 25 |
| `solution_key` | 10 |

Points are awarded only after panel qualification. The repository must distinguish reviewer-maker standing from the slower-progressing proofreader title ladder.

### 3.3 Anonymity

- Uploaders, peer reviewers, thread authors, and commenters may choose public anonymity.
- Public anonymous attribution uses the `Anonymous Scholar #XXXX` form.
- Anonymous activity remains privately linked to its author account for moderation, revision rights, and point attribution.
- Public views must not expose identifying author fields for anonymous content.

### 3.4 Peer review and panel governance

- Any user except a paper's author may submit a structured `positive` or `needs_revision` peer review.
- A net-negative peer-review balance, or at least two `needs_revision` verdicts, changes the paper to `needs_revision`. Qualification and associated maker points are suspended until the author submits a revision.
- A hand-picked `panel_member` evaluates deposits against a rubric. A paper may be qualified only when the rubric average is at least 4.0/5.0 **and** community reviews are net positive with at least one positive review.
- Verified helpful peer reviews award 2 proofreader points each.
- An anonymous deposit remains editable by its actual author through the private account link.

## 4. Shared Visual and Interaction Language

- Compose a symmetrical, classical Empire-style academic journal identity with subtle double-rule borders and geometric laurel/column seal treatment.
- Display the La Codex Agham emblem with the platform name La Codex Agham and governing institution the Kamay Agenda.
- Use traditional serif typography for academic headings, minimalist sans-serif typography for interface controls, and monospace typography for code and LaTeX.
- Light mode uses warm archival paper `#FAF8F5`, deep slate ink `#1E293B`, and antique gold `#9A7B2C`.
- Dark mode uses obsidian slate `#0F172A`, soft cream `#F1F5F9`, and muted brass `#D4AF37`.
- Maintain clear focus states, readable contrast, responsive layouts, and semantic form labels. Do not rely on color alone for status or filter selection.
- Theme selection is available throughout the application and persists in `localStorage`.

## 5. Core View 1 — Search-First Homepage (`/`)

### User stories

- As a PSHS-MC scholar, I want to search papers and problem threads from the homepage, so that I can find useful academic material or an active discussion without first choosing a section.
- As a PSHS-MC scholar, I want to filter results by All, Papers, Problem Threads, Video/Audio, or Discipline, so that I can narrow the live stream to the kind of resource I need.
- As a PSHS-MC scholar, I want deposited reviewers and active problem threads shown in one stream, so that I can discover both formal resources and current peer discussions.
- As a PSHS-MC scholar, I want each result to show its discipline, reviewer track or thread type, and review/solved status, so that I can judge relevance before opening it.

### View requirements

- Put a prominent archive/problem search field near the top of the page, framed by the symmetrical Empire-style archive header.
- Provide filter pills: **All**, **Papers**, **Problem Threads**, **Video/Audio**, and **Discipline**. The Discipline control exposes the canonical academic and Olympiad taxonomies.
- Render a hybrid live stream of paper deposits and active problem threads, with clear visual distinction between result types.
- Paper cards show title, discipline, track/category, thumbnail or media cue when available, anonymous/public attribution, and review status.
- Thread cards show title, discipline/board, recent activity, solved state, and anonymous/public attribution.
- Provide a clear path to `/papers/:id`, `/forum`, and `/compose`.

### Low-fidelity wireframe

```text
+============================================================================+
| La Codex Agham emblem       La Codex Agham          [Theme] [Account]      |
|                         the Kamay Agenda                                 |
+============================================================================+
|                                                                            |
|              THE ACADEMIC ARCHIVE & PROBLEM FORUM                          |
|                                                                            |
|  +---------------------------------------------------------------------+   |
|  | Search papers, reviewers, and problems...                    [Go]  |   |
|  +---------------------------------------------------------------------+   |
|                                                                            |
|  [All] [Papers] [Problem Threads] [Video/Audio] [Discipline v]             |
|                                                                            |
|  LIVE STREAM                                          [Deposit a reviewer]  |
|  ----------------------------------------------------------------------    |
|  [Paper]  Title of deposited reviewer                  [thumbnail/media]   |
|          Track / Category · Discipline · Status · Author or Anonymous      |
|  ----------------------------------------------------------------------    |
|  [Thread] Open problem title                           [Open discussion]  |
|          Board / Discipline · Active · Unsolved · Author or Anonymous      |
|  ----------------------------------------------------------------------    |
|  [Paper]  Another reviewer or exam set                 [thumbnail/media]   |
|          Track / Category · Discipline · Status · Author or Anonymous      |
|  ----------------------------------------------------------------------    |
|                              [Load more]                                   |
+============================================================================+
```

## 6. Core View 2 — Tabbed Paper Repository (`/papers/:id`)

### User stories

- As a PSHS-MC scholar, I want a paper's archival metadata, track, category, discipline, and status presented together, so that I can understand what the deposit is and whether it is qualified.
- As a PSHS-MC scholar, I want to read the abstract and manuscript or play its associated media, so that I can use the deposited resource in the most suitable format.
- As a PSHS-MC scholar, I want to discuss a paper, submit a structured peer review, or inspect community feedback, so that I can help improve its quality.
- As a PSHS-MC scholar, I want copyable BibTeX and APA citations and clear download controls, so that I can cite or retrieve the resource.
- As an anonymous uploader, I want to revise my deposit through my account without revealing my identity publicly, so that I can respond to requested changes while retaining attribution privately.

### View requirements

- Show a formal archival metadata header with title, abstract summary, track, category, discipline, date, and public author attribution or anonymous alias.
- Show an explicit review status: pending panel review, qualified, or needs revision. Explain that qualification depends on both panel rubric and community consensus.
- Provide an embedded document or media player when a compatible file exists, with the supplied thumbnail where applicable.
- Preserve the requested **three-tab interface**:
  1. **Abstract & Manuscript** — abstract, rendered manuscript, document viewer, and available media.
  2. **Community Solutions & Peer Discussion** — discussion/comments, structured positive or needs-revision feedback, peer-review consensus, and any relevant panel status/remarks.
  3. **BibTeX/APA Citations & Downloads** — citation formats with copy actions and available file downloads.
- Authors can see a revision action when status is `needs_revision`; enforce author access using the private account association, including for anonymous deposits.
- Only the author may revise their paper. Do not expose private author identity through public metadata or controls.

### Low-fidelity wireframe

```text
+============================================================================+
| La Codex Agham emblem       La Codex Agham          [Theme] [Account]      |
+============================================================================+
| Home / Papers / [Discipline]                                                |
|                                                                            |
| TITLE OF THE DEPOSIT                                                       |
| [Track] [Material category] [Discipline] [Review status]                  |
| By [Public author or Anonymous Scholar #XXXX] · Deposited [date]           |
| Abstract summary / archival description                                    |
|                                                                            |
| +---------------------+  +----------------------------------------------+ |
| | ARCHIVAL METADATA   |  | Resource preview                             | |
| | Track: ...          |  |                                              | |
| | Category: ...       |  |       [Document / video / audio player]      | |
| | Discipline: ...     |  |       [Thumbnail when supplied]              | |
| | Status: ...         |  |                                              | |
| +---------------------+  +----------------------------------------------+ |
|                                                                            |
| [Abstract & Manuscript] [Community Solutions & Peer Discussion]            |
| [BibTeX/APA Citations & Downloads]                                         |
| -------------------------------------------------------------------------  |
| Active tab content                                                         |
|  - manuscript and media, OR                                                |
|  - comments, structured peer review, consensus/status, OR                  |
|  - citation blocks [Copy BibTeX] [Copy APA] [Download]                     |
|                                                                            |
| [Request revision / Revise deposit — shown only when permitted]            |
+============================================================================+
```

## 7. Core View 3 — Reviewer Composer (`/compose`)

### User stories

- As a PSHS-MC scholar, I want to select an academic or Olympiad track and its canonical discipline, so that my reviewer is discoverable in the correct part of the archive.
- As a PSHS-MC scholar, I want to choose whether I am depositing material, an exam, or a solution key, so that the archive can classify it and apply the correct maker-point weight after qualification.
- As a PSHS-MC scholar, I want a centered paper-sheet editor with formatting and LaTeX insertion, so that I can prepare a readable academic manuscript.
- As a PSHS-MC scholar, I want to preview and print/export my manuscript and attach supported documents, media, and a thumbnail, so that readers can access it in an appropriate format.
- As a PSHS-MC scholar, I want an upload-anonymously option, so that my public identity is hidden while my account retains revision rights and any qualification-based points.

### View requirements

- Keep the editor centered as an academic paper sheet with an unobtrusive formatting toolbar.
- Provide toolbar actions for headings, bold, italic, lists, inline and block LaTeX, and a problem/proof block.
- Include Write/Live Preview mode and a print/export action using the browser's print flow.
- Provide track controls for **Academic** and **Olympiad**. The discipline selector updates to the corresponding canonical options from `config/taxonomy.js`.
- Provide category controls for self-written material (15 points), self-written exam (25 points), and solution key (10 points). Make clear that these are potential points awarded only after qualification.
- Accept document files (`PDF`, `DOCX`, `MD`, `TXT`), media (`MP4`, `WEBM`, `MP3`, `WAV`), and a thumbnail (`JPG`, `PNG`, `WEBP`).
- Show a thumbnail preview after selection and filename/type feedback for chosen files.
- The **Upload Anonymously** toggle explains that public identity is hidden while private authorship, revision access, and qualification-based point attribution remain.
- Submission is a multipart form. Server-side validation enforces required fields, taxonomy membership, category membership, and allowed file types.

### Low-fidelity wireframe

```text
+============================================================================+
| La Codex Agham emblem       La Codex Agham          [Theme] [Account]      |
+============================================================================+
| Deposit a reviewer                                                           |
| Track:  (o) Academic / PSHS G7-10     ( ) Olympiad                         |
| Discipline: [Choose a canonical subject or Olympiad                 v]      |
| Category:   [Self-written material / exam / solution key             v]    |
| Potential maker points after qualification: [15 / 25 / 10]                  |
|                                                                            |
| Title:    [___________________________________________________________]    |
| Abstract: [___________________________________________________________]    |
|           [___________________________________________________________]    |
|                                                                            |
|  +------------------------------------------------------------------------+|
|  | H1  H2  B  I  List  Inline $  Block $$  Problem/Proof  [Write|Preview] ||
|  +------------------------------------------------------------------------+|
|  |                                                                        ||
|  |                    CENTERED PAPER-SHEET EDITOR                          ||
|  |                                                                        ||
|  |                    Write manuscript / LaTeX                            ||
|  |                                                                        ||
|  +------------------------------------------------------------------------+|
|                                                    [Print / Export PDF]     |
|                                                                            |
| Document [PDF/DOCX/MD/TXT] [Choose file]                                   |
| Media    [MP4/WEBM/MP3/WAV] [Choose file]                                  |
| Thumbnail [JPG/PNG/WEBP] [Choose file] [Preview]                           |
|                                                                            |
| [ ] Upload Anonymously                                                     |
|     Public identity hidden; authorship, revisions, and points remain       |
|     privately linked to your account.                                      |
|                                                        [Submit for review] |
+============================================================================+
```

## 8. Core View 4 — Dedicated Discipline Forum (`/forum`)

### User stories

- As a PSHS-MC scholar, I want to browse problems by discipline or training board, so that I can find discussions relevant to my coursework or Olympiad preparation.
- As a PSHS-MC scholar, I want to post a standalone problem thread without uploading a paper, so that I can ask for help with a specific problem.
- As a PSHS-MC scholar, I want to write mathematical notation and participate in a threaded discussion, so that solutions and explanations remain attached to the problem.
- As a PSHS-MC scholar, I want to mark a verified solution on my thread, so that readers can identify the accepted resolution.
- As a PSHS-MC scholar, I want to post anonymously while retaining private authorship, so that I can participate without publicly disclosing my identity.

### View requirements

- Present a categorized AoPS-style board for **Mathematics**, **Physics**, **Computer Science**, **Chemistry**, **Biology**, and **Research Methods**.
- Also provide directory access to the full academic taxonomy and the 14 Olympiad training boards, so the forum uses the same canonical taxonomy as the repository.
- Make it explicit that a problem thread is independent of paper deposits and does not require an upload.
- Provide a new-thread form with title, discipline/board, problem body, LaTeX-capable content, and an anonymity toggle.
- Thread lists show title, board, activity, reply count, solved state, and public/anonymous attribution.
- Thread detail supports discussion and replies. The thread author can mark a comment as a verified solution.

### Low-fidelity wireframe

```text
+============================================================================+
| La Codex Agham emblem       La Codex Agham          [Theme] [Account]      |
+============================================================================+
| Problem Forum                                     [New Problem Thread]     |
| Standalone questions and discussions — no paper upload required.           |
|                                                                            |
| FEATURED DISCIPLINE BOARDS                                                 |
| +----------------+ +----------------+ +----------------+                   |
| | Mathematics    | | Physics        | | Computer Sci.  |                   |
| +----------------+ +----------------+ +----------------+                   |
| +----------------+ +----------------+ +----------------+                   |
| | Chemistry      | | Biology        | | Research Meth. |                   |
| +----------------+ +----------------+ +----------------+                   |
|                                                                            |
| Browse academic subjects [Choose subject                              v]   |
| Browse Olympiad boards  [Choose Olympiad / training board             v]  |
|                                                                            |
| ACTIVE PROBLEM THREADS                                                     |
| [Board] Thread title                              Replies · Active · Open  |
| [Board] Thread title                              Replies · Solved         |
| [Board] Thread title                              Replies · Active · Open  |
|                                                                            |
| NEW PROBLEM THREAD                                                        |
| Title:      [________________________________________________________]     |
| Discipline: [Choose board                                               v] |
| Problem:    [LaTeX-capable problem statement__________________________]    |
|             [________________________________________________________]    |
| [ ] Post as Anonymous Scholar #XXXX                                       |
|                                                [Publish problem thread]   |
+============================================================================+
```

## 9. MVP Acceptance Criteria

1. The homepage exposes the search field, all five requested filter pills, and a single stream containing both paper and problem-thread results.
2. The paper detail view displays archival metadata, a document/media presentation area, and exactly the three specified tabs.
3. The composer exposes both tracks, taxonomy-backed disciplines, all three material categories and point weights, manuscript formatting/LaTeX controls, print/export, supported file inputs, thumbnail preview, and anonymity.
4. The forum exposes the six named discipline categories, access to the full academic and Olympiad boards, standalone thread creation, threaded discussion, and verified-solution affordance.
5. Public anonymity masks identifying author fields while private account linkage remains available for moderation, revision, and points.
6. Deposits cannot gain maker points before panel qualification; reviewer status follows the peer-review and panel rules in this specification.
7. All forms use server-side manual validation, prepared database statements, and the locked stack. The interface remains usable in both persisted light and dark themes.
