# A chart of states

At the end you have run the chart of the sample, and seen its timed transition.

A chart block holds **states** and **transitions**. One state is active at a time. A transition is an arrow to another state, with its condition in square brackets. A state can hold substates. A dot with an arrow marks the state in which it starts.

## Before you start

The sample is open. See [What a block is](software-blocks.md).

## Read the chart

1. Press **Software**, then **Blocks**. Double click `fcc`, then `takeoff_phase`.
2. Read the three states at the top: `Ground`, `Takeoff` and `Airborne`. `Takeoff` holds two substates, `Confirming` and `Armed`.
3. Click a state or a transition to read its description at the right.

The chart arms the autofeather, which feathers the propeller of an engine that fails at takeoff. Above 80 % torque an engine gives takeoff power. At climb power it is below 70 %. `Takeoff` is left only when **both** engines are below 70 %, so the autofeather stays armed when one engine fails.

![The chart of takeoff_phase, with its three states](pictures/blocks-chart.png)

An arrow from the edge of `Takeoff` counts for both states inside it. Where two arrows leave one state, the circled number says which condition is looked at first.

## Run it

**Try it**, under the chart, runs the chart step by step in the workbench. It does not run the generated code, and stores nothing.

1. Tick `on_ground`. Type `90` in `torque_left` and in `torque_right`.
2. Press **Step** twice. The first step only enters the start state, `Ground`. The second takes the transition to `Takeoff`.
3. The table shows `Confirming`, and `feather_arm` is false.
4. Click in the field `torque_left`. There, each Enter is one step. Hold Enter down until the line under the buttons says that step 53, or a later one, is done.

You should see the state `Armed`, and `feather_arm` true. One step stands for 20 ms, so 1 s is 50 steps.

5. Press **Start again**.

## The timed transition

The condition is `duration(torque_left > 80 && torque_right > 80, sec) > 1`: true when both torques were above 80 % for more than 1 s without a break. In the first step in which they are, 0 s have passed. The [reference page](../software-blocks.md) leads to all rules of time.

## Change a chart

Use **Add state** and **Add transition**. A change is checked at once, and **Undo** takes it back.

## If it does not work

- **Step does nothing new.** The condition is not true. Read it, and compare the values you typed.
- **"The chart cannot run as it is".** Repair what the sentences below it name.
- **"The block has no rate".** The length of a step comes from the rate. See [Rates and order](block-rates.md).

Next page: [A logic block](logic-block.md)
