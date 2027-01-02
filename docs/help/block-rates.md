# Rates, order and the numbers in the corners

At the end you can say how often each block of the sample runs, and in which order.

## Before you start

The sample is open. See [Draw blocks and lines](draw-blocks.md).

## Read the sample

1. Press **Software**, then **Blocks**, and double click `fcc`.
2. Look below the name of each block. It says how often the block runs. `fcc` runs at 50 Hz. A block without a rate of its own runs **as its parent**. `air_data` and `torque_schedule` run at 10 Hz.
3. Look at the top right corner of each block. The number is the place in the order: 1 runs first.
4. Double click `air_data`. Its blocks are numbered 1.1 and 1.2.

You should see 1.1 on `altitude_monitor` and 1.2 on `altitude_select`.

![The two blocks inside air_data, with the numbers 1.1 and 1.2](pictures/blocks-rates.png)

The order follows the data: a block runs after the blocks that it reads. You can set it by hand with **Order**. A line against the order reads the value of the last step, and needs the mark **delay**.

## Two rates

A line between two rates carries a small box. **hold** means that the receiver sees the last value until there is a new one. **sample** means that the receiver sees the newest value when it runs. A value that is there for one step only can be lost.

The same boxes stand at a port that is bound to the ICD, when the signal arrives at another rate.

## Try a rate that does not fit

1. Press **Root blocks**, and double click `fcc`.
2. Click `torque_schedule`. In **Rate in Hz**, type `20` and press Enter.
3. Read the sentences under the diagram. A block must run a whole number of times less often than its parent: 50 Hz by 20 Hz is not a whole number.
4. Press **Undo**.

You should see the error go away.

A rate can only be set where it fits. **Start step** says at which step of the parent a slower block runs first. It spreads work over several steps.

## If it does not work

- **There is no number in the corner.** Turn **Order numbers** on.
- **"A rate" is missing.** The root block needs a rate. Its blocks can leave theirs empty.
- **The number did not change after you set an order.** An order is only among the blocks of one parent.

Next page: [Generate the code](block-code.md)
