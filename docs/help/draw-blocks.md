# Draw blocks and lines

At the end you have added a code block with a port, and joined a line to it. You take it back again.

A line carries one signal from one port to another. Its name is that of the port it comes from.

## Before you start

The sample is open. See [What a block is](software-blocks.md).

## Read and change the diagram

Press **Software**, then **Blocks**, and double click `fcc`. **Fit** shows it all. **Arrange** puts the blocks in order. Each change is one step of **Undo**, and nothing is stored before you press **Save**.

## Add a block and a line

1. Press **Add block**. In **Name**, type `flight_log`. In **Kind**, choose code block. Press **Add**.
2. Click `flight_log`. At the right, under **Add a port**, type `air_temp` in **Port name**, choose float in **Data type** and press **Add port**.
3. Under **Ports**, click `air_temp`. In **Unit**, type `degC` and press Enter.
4. Press **Join from…** and choose `fcc.air_temp`.

You should see a line from the port `air_temp` of `fcc` to `flight_log`.

![The new block flight_log, joined to the port air_temp](pictures/blocks-lines.png)

You can also drag from one port to another.

## What the lines mean

Press **Key of the lines**.

| Line | It carries |
|---|---|
| thin | one value, an enumeration or an opaque type |
| thick | an array |
| two thin lines with a dashed centre | a struct |
| dashed | a function call |

A dot says that one line goes to more than one port. Lines that cross without a dot are not joined. A small box on a line, such as **hold** or **sample**, is explained in [Rates and order](block-rates.md). A name in angle brackets comes from further up.

Press **Data types** to read the types on the lines.

## Take it back

Press **Undo** until `flight_log` is gone. The sample is as before.

## When two people changed the same thing

The workbench asks at the top of the screen, with a list beside a diagram of **Base**, **Mine**, **Stored** and **Result**. Answer each with **Keep mine** or **Keep the stored one**. Below each stands what is different with it, and first what becomes an error. Then press **See the result**, **Use this** and **Save**.

## If it does not work

- **The port is under "These do not fit".** Each entry says why: a type or a unit differs. Nothing is converted. Set the same unit.
- **A port can have only one line.** Remove the old line first, with **Remove line**.
- **A block shows a warning or an error.** A new code block has no requirement yet. Select it and read the sentences under the diagram.

Next page: [Rates and order](block-rates.md)
