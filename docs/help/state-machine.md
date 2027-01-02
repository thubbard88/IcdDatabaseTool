# A chart of states

At the end you have run the chart of the sample, and seen its timed transition.

A chart block holds **states** and **transitions**. A state can hold substates. A dot with an arrow marks where to start. A transition has a condition in square brackets.

## Before you start

The sample is open. See [What a block is](software-blocks.md).

## Read the chart

1. Press **Software**, then **Blocks**. Double click `fcc`, then `takeoff_phase`.
2. Read the three states at the top: `Ground`, `Takeoff` and `Airborne`. `Takeoff` holds two substates, `Confirming` and `Armed`.
3. Click a state or a transition to read its description at the right.

The chart arms the autofeather: a propeller is feathered by itself when its engine fails at takeoff. `Takeoff` is left only when both engines are below 40 %, so it stays armed when one engine fails.

![The chart of takeoff_phase, with its three states](pictures/blocks-chart.png)

A transition from the edge of `Takeoff` leaves from any state inside it. The circled numbers say which is looked at first.

## Run it

Under **Try it**, nothing is stored. It runs the reference in the workbench, not the generated code.

1. Tick `on_ground`. Type `90` in `torque_left` and in `torque_right`.
2. Press **Step** twice. The first step only enters the chart.
3. The table shows `Confirming`, and `feather_arm` is false.
4. Click in the field `torque_left`, and hold Enter down for about two seconds.

You should see the state `Armed`, and `feather_arm` true. It took more than 1 s of steps of 20 ms.

5. Press **Start again**.

## The timed transition

The condition is `duration(torque_left > 60 && torque_right > 60, sec) > 1`: true when the part inside the brackets was true for more than 1 s. The count begins at 0 in the first step in which it is true. The rules of time, and of the order of actions, are in the [reference page](../software-blocks.md).

## Change a chart

Use **Add state** and **Add transition**. A change is checked at once, and **Undo** takes it back.

## If it does not work

- **Step does nothing new.** The condition is not true. Read it, and compare the values you typed.
- **"The chart cannot run as it is".** Read the sentences under **Try it**, and repair what they name.
- **The block has no rate.** A chart with a time needs one. See [Rates and order](block-rates.md).

Next page: [A logic block](logic-block.md)
