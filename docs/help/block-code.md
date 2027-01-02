# Generate the code

At the end you have the C++ of the sample, and you know what "stale" means.

The workbench writes C++17: a header for each block, the code that calls the blocks in their order, and all code of chart and logic blocks. You write the inside of each code block.

## Before you start

You need a copy of the sample (see [Get started](start.md)) and the command line tool `icd-workbench`, which is not part of the extension. The page [Command line](../cli.md) says how to get it.

In the folder `puffin-p212`, `icd` holds the project, and `software` the hand-written code of the three code blocks.

## Generate

1. Open a terminal in the folder `puffin-p212`.
2. Type `icd-workbench blocks generate icd --out software/generated` and press Enter.

You should see a list of files, each "written", then the blocks that are "Not tested" yet, and "Result: ok".

## Look at one block

1. Open `software/generated/icd_blocks/fcc/trim_law.hpp`, which was written just now. It has a class `Block` with the ports of `trim_law` as `In` and `Out`.
2. Open `software/trim_law.hpp`, which a person wrote. Its class `TrimLaw` derives from that `Block`, and has the functions `init` and `step`.
3. Find `Ports_5bdc748b` in both. This is the port tag. It is made from the names, types and units of the ports.

When somebody changes a port, the tag changes, and your code does not compile any more. So nobody can miss it. Change your code, and copy the new tag into it.

## Never change the generated files

The next run writes over them. Keep your own code outside the folder `generated`.

## What "stale" means

The code is **stale** when the design has changed and the files were not written again. To ask, type:

```sh
icd-workbench blocks generate icd --out software/generated --check
```

You should see "all as they would be written". The result is "not assessed", with exit code 21, while there are blocks that are not tested.

With `--check` nothing is written. Each file that differs is named, and the exit code is 22. On a build server, this stops a build with old code.

## In VS Code

The same can be done without the command. Open the folder `puffin-p212` in VS Code first (the menu File, then Open Folder): files are written only into a folder that is open.

- Each block whose files are not up to date says **stale header** or **stale code**. Before the folder is open, it says **not compared**.
- **Code**, in the part **Blocks**, lists the files that differ. **Write generated files** writes them from the saved project. The first time it shows the whole path: press **Write into this folder**.
- **Open source**, at the right of a code block, opens your own file.

## With Bazel

You can skip this if you do not build with Bazel. A `BUILD.bazel` is written beside the files. Make a `MODULE.bazel` in a folder above. Your code of a block is a library of its own: type its label in the field **Bazel label** of the block. On **Requirements**, in the part **Of software blocks**, you can set who may use the libraries, and leave the test programs out. The [reference page](../software-blocks.md) says more.

## If it does not work

- **A folder "has other files".** Choose an empty folder for `--out`.
- **"Left out" and the name of a block.** It has an error, so neither it nor the blocks around it are written. Open it under **Blocks**, and repair what **Checks** says.
- **"command not found".** Type `node`, the path of `icd-workbench.js`, and then `blocks generate` with the rest.

Next page: [A chart of states](state-machine.md)
