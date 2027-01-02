# Generate the code

At the end you have the C++ of the sample, and you know what "stale" means.

The workbench writes C++17: a header for each block, the code that calls the blocks in their order, and all code of chart and logic blocks. You write the inside of each code block.

## Before you start

You need a copy of the sample (see [Get started](start.md)) and the command line tool `icd-workbench`. The page [Command line](../cli.md) says how to get it.

The sample has the hand-written code of its three code blocks in the folder `software`.

## Generate

1. Open a terminal in the folder `puffin-p212`.
2. Type `icd-workbench blocks generate icd --out software/generated` and press Enter.

You should see a list of files, each "written", and "Result: ok".

3. Open `software/generated/icd_blocks/fcc/trim_law.hpp`. It declares the class that your code derives from.
4. Compare it with `software/trim_law.hpp`. The names of the ports and their types are the same.

The word `Ports_` with eight characters is the port tag. It is made from the ports. When a port changes, the tag changes, and your code does not compile until you look at it. That is wanted.

## Never change the generated files

The next run writes over them. Keep your code outside that folder.

## What "stale" means

The code is **stale** when the design has changed and the files were not written again. Ask with:

```sh
icd-workbench blocks generate icd --out software/generated --check
```

You should see "all as they would be written".

Nothing is written. Each file that differs is named `different`, `missing` or `no longer generated`, and the command ends with exit code 22. Use it in your build server.

## With Bazel

A `BUILD.bazel` is written beside the files. Put the label of your own library of each code block in the field **Bazel label**, and make a `MODULE.bazel` above the folder. The [reference page](../software-blocks.md) says what is written.

A block with an error is left out, and so are the blocks that hold it. The command names the reason.

## If it does not work

- **A folder "has other files".** Choose an empty folder for `--out`.
- **A block is left out.** Open it under **Blocks**, and repair what **Checks** says.
- **Your code does not compile after a change.** Read the new header, and change your code and the tag.
- **"command not found".** Run `node icd-workbench.js` with the path of the file.

Next page: [A chart of states](state-machine.md)
