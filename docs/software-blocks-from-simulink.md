# Coming from Simulink and Stateflow: what is different

Read this first if you know Simulink and Stateflow. The diagrams look alike. They do not mean the same in all places.

**Nothing on this page was tried in MATLAB.** What is said about Simulink and Stateflow was read in their public documentation (R2026b, on 2027-01-01), or was not checked at all. No run of this workbench was compared with a run there. Do not move a model by hand and expect the same results without your own comparison.

## The model

| Here | What you may expect |
|---|---|
| A diagram says which blocks there are, their lines, rates and order. What a code block does is hand-written C++ | The whole behaviour is in the model |
| There is no simulation of a whole program. **Try it** runs one chart block or one logic block | A model runs as a whole |
| A logic block takes only elements from a closed list. No filters, integrators, tables, trigonometry or division: these are code blocks | A large library |
| One program is one root block with its blocks. Root blocks have no lines between them: they meet as signals of the ICD | One model with references |
| Nothing is converted between types or units. A line that does not fit is an error | Conversion and inheritance of types |
| A line between two rates needs the mark that says so, **hold** or **sample** | Rate transition blocks |
| A line against the order needs the mark **delay** | A unit delay block |
| One block stands in one place. It cannot be used twice | Library blocks and referenced models |

## Charts

The notation, `duration` and `after` follow the documentation of Stateflow. The list of differences, with what the documentation leaves open, is in [the chart rules, section 6](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/software-blocks-charts.md#6-stateflow). The main ones:

- An out port that no action sets in a step **keeps its value**. Stateflow has a chart parameter that resets it at each step.
- A transition from a substate to its outer state does **not** leave the outer state. Stateflow does, when the arrow ends at the outer edge. A chart that you copy by hand can act differently.
- The first step only enters the chart. A condition cannot read an out port.
- There are no parallel states, history, junctions, events, graphical functions or actions on transitions.

## Logic

- AND, OR, NOT, XOR, NAND, NOR and NXOR on true and false give the results that the documentation of the Logical Operator block describes. One difference: a vector of length 1 stays a vector here.
- Gates take only true and false. Simulink also takes numbers.
- Nothing is claimed about integer arithmetic. Integers wrap around when they overflow, and nothing is added to catch it.
- A comparison with a value that is not a number (NaN) is false, except `!=`.
- Time is counted in whole steps, rounded up. The rules say how: [logic rules](https://github.com/thubbard88/IcdDatabaseTool/blob/main/docs/design/software-blocks-logic.md).

## Code

The generated code is C++17, written by the workbench, not by Embedded Coder. Its form is its own: do not expect the names, files or interfaces of another generator. No static analysis and no MISRA check is done on it.
