---
name: governed-projects
description: Work on governed projects of ICD Workbench - PostgreSQL accounts and rights, approvals, protected releases, the audit record, and the SQL protection that an administrator installs. Covers frozen forms, neutral wording, tests as an attacker, and what may not be made public.
---

# Governed projects

A project in PostgreSQL can be *governed*: the server, not the workbench, decides who may edit, approve and release, and keeps a record that users cannot change. Everything else (folders, ordinary databases) goes on without this.

Read in this order: `docs/approvals.md` (for users), `docs/design/governed-projects.md` (design and decisions), `docs/design/governed-security.md` (each rule with the test that tries to break it).

## Where

| | |
|---|---|
| The SQL, by the question of a reviewer | `src/storage/protection/` |
| Which piece comes when, in an installation and an upgrade | `src/storage/postgresProtection.ts` |
| Taking a project over, and updates | `src/storage/postgresMoveOver.ts` |
| The workbench as a client | `src/storage/postgresGoverned.ts`, `src/core/governed.ts` |
| Screens | `src/webview/components/governed/`, `src/webview/components/ApprovalsPanel.tsx`, `src/webview/components/prepareRelease/` |

## Rules

- **The server trusts nothing that a client says.** A user can connect with any SQL console. A rule that only the page keeps is no rule.
- **A form that has shipped is never changed**, not even a space. Its SQL is in `test/governed/installed`. Something new is the next form, with an upgrade that an administrator runs. A cut-off upgrade leaves the old one whole.
- A new function sets its own `search_path`, says who may execute it, and takes locks in the order of the others.
- When something about the protection is not as it should be, nothing is approved or released, and the message says what to do.
- A change of the design, of an accepted warning or of the rules ends the approvals.
- **The administrator of the database is trusted**, and the texts say so: "protected against changes by users". Never "tamper-proof".
- Every rejected act is an answer with a reason, not an error of the database.

## Tests

Think as somebody with the rights of an editor, a reviewer or a project manager, and a console, who wants to release without approval, to approve their own work, or to change the record. Each attempt is a test that is refused (`test/governed/attacks.test.ts`, `test/governed/security.test.ts`).

`test/governed/setting.ts` makes a database with the protection and an account for each role. Without a server it runs in PGlite, with one session and without passwords. What two people do at the same moment, and who somebody really is, is only shown on a real server: such tests are skipped on your computer and run in CI on PostgreSQL 16, 17 and 18. Say so in your report.

## What is not made public

If you find a way round the protection, tell the owner in private. In code, tests, commits, issues and the changelog, say what the protection does now, in neutral words, and never how an older form could be got round. Databases stay on an old form until their administrator updates them.

This code has not been reviewed by an outside security expert. Do not write that it has.
