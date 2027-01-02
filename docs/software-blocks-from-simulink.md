# Coming from Simulink and Stateflow: what is different

Read this first if you know Simulink and Stateflow. The diagrams look alike. They do not mean the same in all places.

**Nothing on this page was tried in MATLAB.** What is said about Simulink and Stateflow was read in their public documentation (R2026b, on 2027-01-01 and 2027-01-02). No run of this workbench was compared with a run there. Do not move a model by hand and expect the same results without your own comparison.

## The model

What the workbench does:

- A diagram says which blocks there are, their lines, rates and order. What a code block does is hand-written C++, which the workbench does not read.
- There is no simulation of a whole program. **Try it** runs one chart block or one logic block.
- A logic block takes only elements from a closed list. Filters, integrators, tables, trigonometry and division are code blocks.
- One program is one root block with its blocks. Root blocks have no lines between them: they meet as signals of the ICD.
- One block stands in one place. It cannot be used twice.

Where the same thing works in another way:

| Here | In Simulink, by its documentation |
|---|---|
| Each port has its type. Nothing is inherited or converted, and a line between two types is an error | Blocks [can inherit data types](https://www.mathworks.com/help/simulink/ug/control-signal-data-types.html), and a Data Type Conversion block converts |
| A line between two units is an error | A difference in units gives [a warning by default](https://www.mathworks.com/help/simulink/ug/unit-consistency-checking-and-propagation.html). An option of the model converts by itself |
| A line between two rates needs the mark **Rate change**. The diagram then says **hold** or **sample** | The [Rate Transition block](https://www.mathworks.com/help/simulink/slref/ratetransition.html) hands data from one rate to another. An [option](https://www.mathworks.com/help/simulink/gui/automaticallyhandleratetransitionfordatatransfer.html), off by default, inserts it |
| A line against the order needs the mark **delay** | The [Unit Delay block](https://www.mathworks.com/help/simulink/slref/unitdelay.html) holds its input for one sample period |

## Charts

The notation, `duration` and `after` follow the documentation of Stateflow. The list of differences, with what the documentation leaves open, is in [the chart rules, section 6](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/software-blocks-charts.md#6-stateflow). The main ones:

- An out port that no action sets in a step **keeps its value**. Stateflow has a chart parameter that resets it at each step.
- A transition from a substate to its outer state does **not** leave the outer state. From the documentation of Stateflow we read that it is left there when the arrow ends at its outer edge, but no page says so in one sentence. A chart that you copy by hand can act differently.
- The first step only enters the chart. A condition cannot read an out port.
- There are no parallel states, history, junctions, events, graphical functions or actions on transitions.

## Logic

- AND, OR, NOT, XOR, NAND, NOR and NXOR on true and false give the results that the documentation of the Logical Operator block describes. One difference: with a single vector as input, that block always gives one value. Here a vector of length 1 stays a vector.
- Gates take only true and false. The Logical Operator block also takes numbers, and [takes one that is not zero as true](https://www.mathworks.com/help/simulink/slref/logicaloperator.html).
- Nothing is claimed about integer arithmetic. Integers wrap around when they overflow, and nothing is added to catch it.
- A comparison with a value that is not a number (NaN) is false, except `!=`.
- Time is counted in whole steps, rounded up. The rules say how: [logic rules](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/software-blocks-logic.md).

## Code

The generated code is C++17, written by the workbench. Its form is its own: do not expect the names, files or interfaces of another generator. No static analysis and no MISRA check is done on it.
