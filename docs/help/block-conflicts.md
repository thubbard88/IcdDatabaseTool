# Two people, one diagram

At the end you have settled a change that two people made to the same block.

## When you are asked

When you save, the workbench puts the changes of two people together by itself. It asks only when both changed the same value, such as the rate of one block, or when one removed what the other changed.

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

1. Read what each of you did.
2. Read the lines below **Keep mine** and below **Keep the stored one**. They say how the program then runs. A line that begins with "! Error" says what would be wrong.
3. Press **Keep mine**.
4. Press **See the result**, and read how the program now runs.
5. Press **Use this**, then **Save**.

You should see "No unsaved changes". The start step is 2 in both windows.

## Look at what changed since the last commit

Press **Release**, then **Changes**, and read **How the program runs**. To see two versions on the diagram, choose them in **From** and **To**, press **Compare**, then **Compare the blocks on the diagram**.

## With Git

Each of you can also work in a clone. Type these in the folder that holds `icd`:

1. `git merge` and the name of the other branch. When you see "CONFLICT", Git has stopped. Do not edit the files.
2. `icd-workbench merge icd`. You should see numbered questions, each with "before", "mine" (your branch) and "theirs". Without a question it writes the files at once: go to step 4.
3. All answers in one run: `icd-workbench merge icd --choose 1=mine --choose 2=theirs`. You should see "The two versions are put together".
4. Look at the diagram in the workbench. Then `git add -A icd` and `git commit`.

**When Git does not stop,** it can still put a change into the wrong block. After the merge, type `icd-workbench merge icd --check`. You should see "0 differences". If not, it names each value: repair it in the workbench, and commit.

**A rebase is refused.** Type `git rebase --abort`, and use `git merge`. [A project in Git](../git.md#finish-a-merge) says more.

## If it does not work

- **You see no question after Save.** The two changes were not about the same value, or the second window has another copy of the sample open.
- **"The two versions of the blocks do not fit together".** Together they are wrong: two new blocks with one name, for example. Repair it, or save it as it is.
- **See the result cannot be pressed.** A question has no answer yet. The list says which.

Back to [Get started](start.md)
