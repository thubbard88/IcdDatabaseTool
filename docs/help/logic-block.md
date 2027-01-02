# A logic block

At the end you have run the fault monitor of the sample, and know when to write code instead.

A logic block is a diagram of elements from a fixed list: gates, comparisons, select, latch, edge, delays and a few sums. Its out ports are true or false.

## Before you start

The sample is open. See [What a block is](software-blocks.md).

## Read the fault monitor

1. Press **Software**, then **Blocks**. Double click `fcc`, then `air_data`, then `altitude_monitor`.
2. Follow the line from left to right. **Subtract** gives the difference of the two altitudes. **Abs** takes its minus sign away. The comparison `> 200 ft` is true when the two are too far apart.
3. **On delay** becomes true when that was so for 2 s without a break. The latch, **fault**, then stays true until its port `reset` is true. That is at a landing, when `on_ground` changes from false to true.

The out port `differs` says it at once, and `disagree` after the 2 s.

![The fault monitor: subtract, abs, comparison, on delay and latch](pictures/blocks-monitor.png)

## Run it

1. Under **Try it**, type `12000` in `alt_left` and `12500` in `alt_right`.
2. Press **Step**. The table shows that `differs` is true at once.
3. Click in the field `alt_right`. There, each Enter is one step. Hold Enter down until the line under the fields says that step 21, or a later one, is done.
4. `disagree` is now true. One step stands for 100 ms, so 2 s are 20 steps.
5. Type `12000` in `alt_right`, and press **Step**.

You should see `differs` false and `disagree` still true: the latch holds.

6. Tick `on_ground` and press **Step**. The fault is gone.

## Logic or code

Use a logic block for a monitor, a condition for a mode, or a fault that must stay until a reset. Use a code block for filters, integrators, tables, trigonometry, division, and anything with its own state that is not on the list. The [reference page](../software-blocks.md) has the list of elements.

A comparison with a value that is not a number (NaN) is false, except `!=`. So this monitor does not report a sensor that gives NaN. To catch that, join a value to both ports of a **Comparison** with `!=`, and take it in with an **OR**.

## Make one of your own

Add a block of the kind logic with **Add block**, and open it. **Add port** gives it ports, **Add element** places an element: type its name and press Enter. Drag from a port to an element to join them. A port with a unit needs the same unit on all that it is compared with.

## If it does not work

- **"! Error" stands under an element.** Select it. What is wrong stands at the right.
- **A number cannot go to an out port.** Compare it with a limit first.
- **A rate is missing.** A block with a time needs one.

Next page: [Requirements and the test harness](block-tests.md)
