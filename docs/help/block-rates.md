# Rates, order and the numbers in the corners

At the end you can say how often each block of the sample runs, and in which order.

## Before you start

The sample is open. See [Draw blocks and lines](draw-blocks.md).

## Read the sample

1. Press **Software**, then **Blocks**, and double click `fcc`.
2. Look below the name of each block. It says how often the block runs. The program `fcc` runs at 50 Hz, one step every 20 ms. `takeoff_phase` has no rate of its own, and runs "as its parent". `air_data` and `torque_schedule` run at 10 Hz, in every fifth step.
3. Look at the top right corner of each block. The number is the place in the order: 1 runs first.
4. Double click `air_data`. Its blocks are numbered 1.1 and 1.2.

You should see 1.1 on `altitude_monitor` and 1.2 on `altitude_select`.

![The two blocks inside air_data, with the numbers 1.1 and 1.2](pictures/blocks-rates.png)

The order follows the data: a block runs after the blocks that it reads. You can set it by hand in the field **Order**.

A **call**, a dashed line, gives no order. If the caller runs first, it finds the other block as it was before this step, and **Checks** warns at the line. If the other block should run first, give it a lower **Order**. If it is meant, type an **Order** for both, or accept the warning.

Sometimes two blocks read each other. Then one of them must use the value of the step before. Select its in port, and tick **Delay: reads the value of the last step**. The line then carries the small box **delay**.

## Two rates

A line between two rates carries a small box.

| Box | From | The receiver |
|---|---|---|
| **hold** | a slow block to a fast one | reads the same value several times, until there is a new one |
| **sample** | a fast block to a slow one | reads the newest value when it runs, and never sees those between |

With **sample**, a value that is true for one step only can be lost.

The same words stand beside a signal of the ICD that arrives at another rate than the program runs.

## Time in your own code

The header of a code block that has a rate says the time between two steps in seconds, as `kStepSeconds`: 0.02 for `trim_law`. Use it in your code, and never type the number. When somebody changes the rate, generate and build again.

## Try a rate that does not fit

1. Press **Root blocks**, and double click `fcc`.
2. Click `torque_schedule`. In **Rate in Hz**, type `20` and press Enter.
3. The block says **! Error**. Read the sentence at the right, below its values. The rate of the parent, divided by the rate of the block, must be a whole number. 50 Hz divided by 20 Hz is 2.5.
4. Press **Undo**.

You should see the error go away.

**Start step** says in which step of the parent a slower block runs first. With 1 for one block and 2 for another, the two do not run in the same step, and the longest step gets shorter.

## If it does not work

- **There is no number in the corner.** Turn **Order numbers** on.
- **An error says that there is no rate.** The root block needs one. The blocks inside can leave theirs empty.
- **The number did not change after you set an order.** An order is only among the blocks of one parent.

Next page: [Generate the code](block-code.md)
