# Pilot with independent engineers

A plan and a form, for the owner of the project to run. Nobody has been asked yet, and there are no results yet.

## What it is to show

Whether engineers who did not build the workbench can do their own work with it: what stops them, what they get wrong because of it, and whether data is ever lost. It does not show that the analysis is correct, and it is no qualification.

## Who and what

- **3 to 5 engineers** from at least two teams, with at least one from systems, one from software and one who looks after the data (Git or a database). None of them has worked on the workbench.
- **Data**: the example project first, then a project of their own that is made up, made anonymous, or that they are allowed to use. It stays with them. Nobody sends project data, screenshots of it or exports from it.
- **Version**: one `.vsix` for all, with its version and checksum written down. An update during the pilot is noted with its date.
- **Two weeks**, about four hours for each person, and one talk of half an hour at the end.
- Everyone keeps their present way of working. No decision rests on the workbench alone.

## What they do

| | Task | Done when |
|---|---|---|
| 1 | Install the package, and load the example project | The Checks screen shows its findings |
| 2 | Find out why one of the findings is there, and mend it | The finding is gone, and they can say why it was there |
| 3 | Enter a small interface of their own: 2 LRUs, 1 bus, about 10 signals | Each signal has a place in a frame, a sender and a receiver |
| 4 | Change the rate of a signal, and say what it affects | They name every receiver concerned |
| 5 | Commit, release, change something, and compare with the release | The comparison shows that change and nothing else |
| 6 | Two people change the same project at once, through Git or a database | Both changes are there |
| 7 | Generate a header or a report, and compare it with what they use today | Differences are written down |
| 8 | Back up, spoil a file on purpose, restore ([Running it](operations.md)) | The project is as it was |

Watch at least two people do tasks 1 to 3 without helping. Note the time, and where they stop.

## Stop at once

- Data was lost, or changed without anyone doing so, and cannot be brought back with [Running it](operations.md).
- The workbench shows or generates a wrong value without a warning.

Keep the folder as it is, stop the pilot for everybody, and find the cause first.

## Keeping track

One GitHub issue for each blocker or fault, without names of people, companies or projects, with the steps on the example project if they can be repeated there. At the end one page: who took part (role only), what was tried on which system and editor, each fault with what became of it, and what is left open. The pilot is done when every task was tried by at least two people, no fault under "Stop at once" is open, and every other blocker is mended or listed in the README under Limits.

# Form for feedback

Copy this for each person. Leave out names, and anything about your project that others may not know.

```text
Date:
Role (systems, software, hardware, data, other):
Years with interface control documents:
What you use today:
System and editor, with versions (Help > About):
Version of ICD Workbench:
Data kept in (folder, folder in Git, PostgreSQL):
Size of the project you tried (signals, LRUs, about):

For each task 1 to 8: done alone / done with help / not done / not tried, minutes, what stopped you
1 Install and load the example:
2 Explain and mend a finding:
3 Enter an interface of your own:
4 Change a rate and say what it affects:
5 Commit, release, compare:
6 Two people at once:
7 Header or report against yours:
8 Back up and restore:

Was anything lost, or changed without you doing it? What, and what did you do before?
Was any number, check or generated text wrong? What did you expect, and from which source?
Was there a word or a screen you did not understand?
What was slow? What did you do, and about how long did it take?
What would have to change before you used it for real work?
What did it do better than what you use today?
May the maker ask you about this? (Do not write an address here. Tell the person who gave you the form.)
```
