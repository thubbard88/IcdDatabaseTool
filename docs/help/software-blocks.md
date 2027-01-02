# What a block is, and who owns what

At the end you know the parts of the sample program, and what you write yourself.

A **block** is one piece of the software. It has **ports**: an in port takes a value, an out port gives one. Lines join the ports, as in a block diagram. A program runs in **steps**: at 50 Hz, one step every 20 ms. There are four kinds of block.

| Kind | What it is | Who writes the inside |
|---|---|---|
| parent block | holds other blocks | nobody: it has no code of its own |
| code block | one function or one class in C++ | you |
| chart block | states and transitions, drawn here | the workbench |
| logic block | gates, comparisons and timers, drawn here | the workbench |

## Who owns what

- **The diagram owns the structure.** Which blocks there are, their ports, the lines, the rates and the order.
- **Your C++ owns what a code block does.** The workbench never reads or changes it.
- **The workbench writes the rest:** a header for each block, the code that calls the blocks in order, and all code of chart and logic blocks.

If your code does not match the diagram, it does not compile. See [Generate the code](block-code.md).

## Before you start

The sample aircraft is open. See [Get started](start.md).

## Look at the sample program

1. Press **Software**, then **Blocks**. There is one root block, `fcc`. A root block is a whole program. This one runs in both flight control computers, FCC-A and FCC-B.
2. Double click `fcc`. You are now inside it.
3. Click `trim_law`. Read its values at the right: **Source file**, **Rate** and the ports.
4. Click `air_data`, and read its description.
5. Press **List** to see the same as tables. Press **Diagram** to go back.

You should see four blocks inside `fcc`: `air_data`, `takeoff_phase`, `trim_law` and `torque_schedule`.

![The four blocks inside fcc, with their lines and the signals of the ports](pictures/blocks-root.png)

## Ports and the ICD

The ports at the left and right edge of `fcc` are signals of the ICD, such as `[Pressure Altitude]`. They are the only way in and out of the program. The code that reads the bus messages and fills these ports is yours.

The words **hold** and **sample** in the picture are about two rates. [Rates and order](block-rates.md) explains them.

**not compared** below a block is about its C++ files: the workbench has not looked at them, as their folder is not open. [Generate the code](block-code.md) says how to open it.

## If it does not work

- **There is no root block.** The project is not the sample, or it is an old copy. Open the sample again.
- **The diagram is empty.** You are inside a block with nothing in it. Press **Root blocks**.
- **You come from Simulink or Stateflow.** Read [what is different](../software-blocks-from-simulink.md) first.

Next page: [Draw blocks and lines](draw-blocks.md)
