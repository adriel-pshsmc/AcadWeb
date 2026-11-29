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
