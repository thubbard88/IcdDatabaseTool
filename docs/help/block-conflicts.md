# Two people, one diagram

At the end you have settled a change that two people made to the same block.

## When you are asked

Two people can work on one project at the same time. When you save, the workbench puts both changes together by itself: two blocks, or two ports of one block, need no answer. It asks only when both changed the same value, such as the rate of one block, or when one removed what the other changed.

## Before you start

The sample is open. See [What a block is](software-blocks.md). Here you play both people, in two windows of VS Code.

## Make two changes

1. In VS Code, choose New Window in the menu File. In the new window, run **ICD Workbench: Choose Data Folder**, and choose the folder `icd` in the same `puffin-p212`.
2. In the first window, press **Software**, then **Blocks**. Double click `fcc`, click `torque_schedule`, type `2` in **Start step** and press Enter. Do not save.
3. In the second window, do the same with `3`. Then press **Save**.
4. In the first window, press **Save**.

You should see "Someone else changed the same value" at the top of the first window, and a diagram with one question.

![The question about the start step of torque_schedule, beside the diagram](pictures/blocks-conflict.png)

## Answer the question

Above the diagram you choose the version that it shows.

| Version | What it is |
|---|---|
| **Base** | the blocks as both of you had them before |
| **Mine** | with your change, not saved yet |
| **Stored** | with the change of the other person, saved |
| **Result** | what your answers give |

1. Read what you did, and what the other person did.
2. Read the lines below **Keep mine** and below **Keep the stored one**. They say how the program runs with that answer. A line that begins with "! Error" says what would be wrong.
3. Press **Keep mine**.
4. Press **See the result**, and read how the program now runs.
5. Press **Use this**, then **Save**.

You should see "No unsaved changes". The start step is 2 in both windows.

## Look at what changed since the last commit

Press **Release**, then **Changes**. Under **How the program runs** you read what runs otherwise since the last commit.

To see it on the diagram, choose two versions in **From** and **To**, press **Compare**, and then **Compare the blocks on the diagram**. You see the blocks before and after, with what differs.

## With Git

Each of you can also work in a clone of your own, and merge with Git. Git knows nothing of blocks: it can stop where nothing is wrong, and go on where something is. When `git merge` stops, type `icd-workbench merge icd`. It asks the same questions as a save, with numbers. Answer with `--choose 1=mine` or `--choose 1=theirs`. [A project in Git](../git.md) says more.

## If it does not work

- **You see no question after Save.** The two changes were not about the same value, or the second window has another copy of the sample open.
- **"The two versions of the blocks do not fit together".** No value was changed by both, but together they are wrong: two new blocks with one name, for example. Nothing is asked. Repair it, or save it as it is.
- **See the result cannot be pressed.** A question has no answer yet. The list says which.

Back to [Get started](start.md)
