# A guide for the independent review of governed projects

**This review has not been done.** Until it has, nobody should rely on governed projects in production, and the product does not advertise them as reviewed. It is for a person who did not write any of it and knows PostgreSQL. Allow for two days.

## The question

Can a user of the database do something in a governed project that their rights do not allow, or change a record that stays, without the administrator's help? What the administrator can do is no finding: they are trusted ([governed-projects.md](governed-projects.md), section 1). Something the administrator could easily do by mistake is one.

## In this order

1. **The threat model**: sections 1 and 2.3 to 2.8 of [governed-projects.md](governed-projects.md).
2. **[governed-security.md](governed-security.md)**: rules, who runs what, transactions, upgrade, all objects.
3. **The SQL as it is installed**: `test/governed/installed/form-1.sql`, `form-2.sql`, `form-3.sql` and `govern.sql`. A function that a later form makes anew holds as the later form has it. Then `form-3.catalogue.txt`, which is what the server makes of it.
4. **The modules** in `src/storage/protection/`, beside it: `rolesAndRights.ts`, `workingCopy.ts` and `approvals.ts` first.
5. **The tests** in `test/governed`, for what they do not try.

## Try it

Use a PostgreSQL 16 or newer that holds nothing else. `ICD_TEST_POSTGRES=postgres://… npx vitest run test/governed` runs the tests on it. `icd-workbench govern` writes the script for a project of your own ([cli.md](../cli.md)). Then sign in as an editor, with the aim to approve and to release.

## Questions worth the time

- For each rule in section 2 of governed-security.md: is it complete, and is its test a fair attempt?
- Is a rule missing?
- Does any function that runs as its owner use something the caller controls: a name, a path, a type, an operator, a setting?
- Is there a statement that changes a row and calls neither a policy nor a trigger?
- Is the list of what puts an account above the rules complete (governed-security.md, section 3), for each version of PostgreSQL from 16 on? Does it name something that is harmless?
- Is there an edit of the design that leaves neither a contributor nor a difference in `tally` (governed-security.md, section 3)?
- What does an account without a right in a project still learn about it?
- What can two transactions do at the same moment that one cannot?
- Can an edit reach a commit without its author?
- What is left in the database after a script that was stopped, or was run in parts?
- Does `protect()` take away all that an earlier owner may have given?

## What to write down

For each finding: the form of the protection, the version of PostgreSQL, the rights of the account, the statements, and what should have happened. **Send findings to the owner of the project privately, and not as a public issue.** For the review as a whole: the commit that was looked at, what was read, what was tried, what was left out, and by whom and when.

A finding is mended in a new form of the protection. Forms that databases have are never changed.
