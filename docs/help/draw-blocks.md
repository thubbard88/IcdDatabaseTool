# Draw blocks and logic

A block is one piece of the software: a parent block that holds others, hand-written code, a chart, or a logic block. This page shows how to read and change the diagram, and how to build a monitor in a logic block: a fault when two altitudes differ by more than 50 ft for 2 s.

## Read and change the diagram

Press **Software**, then **Blocks**. The diagram shows what is inside one parent block. Double click a parent block, a chart block or a logic block to see inside it, and click a block or a line to read its values. **List** shows the same as tables. **Key of the lines** says what the forms of the lines mean.

**Add block** starts a change. Each change is one step of **Undo**, and nothing is stored before you press **Save**.

In a chart block, **Add state** and **Add transition** draw its states, and **Try it** runs it.

## Make a logic block

1. Press **Add block**. Give it a name, and choose the kind logic.
2. Double click the new block. Its diagram is empty.
3. At the right, type the rate of the block. An element with a time needs it.
4. Under **Add a port**, add the in ports baro and radio with the data type double, and reset with bool. Add the out port fault with bool.
5. Select baro, and type ft in **Unit**. Do the same for radio.

## Build the monitor

1. Press **Add element**. Type subtract, and press Enter. Then place Abs, Comparison, On delay and Latch in the same way.
2. Drag from the port baro to port 1 of Subtract, and from radio to port 2. Or select an element, and choose what each port comes from at the right.
3. Join Subtract to Abs, Abs to Comparison, Comparison to On delay, and On delay to the port set of Latch. Join the port reset to the port reset of Latch, and Latch to fault.
4. Select Comparison, and type 50 in the field Compare with. It is in ft, as that is what arrives.
5. Select On delay, and type 2 as its time.
6. Press **Arrange** to put the elements in order.

You should see no error under the diagram.

## Try it

Under **Try it**, type 100 for baro and press **Step** several times. The table shows the value of each port and element. The fault comes when 2 s have passed. This runs the reference in the workbench, and not the generated code.

**The code.** Words such as **stale header** under a block say that its files on disk are not what would be written now. Its properties say what to do. **Open source** opens your own file. **Code** shows the generated text and writes it.

## When two people changed the same thing

The workbench asks at the top of the screen, and shows **Base**, **Mine**, **Stored** and **Result**. Answer each with **Keep mine** or **Keep the stored one**. Then press **See the result**, **Use this** and **Save**.

## If it does not work

- **"! Error" stands under an element.** Select it. What is wrong stands at the right, and in the list under the diagram.
- **A logic block gives only booleans.** A number cannot go to an out port. Compare it with a limit first, or use a code block.
- **The number was written for another unit.** The unit of a port was changed later. Nothing is converted. Type the number again, or say that it is right.
- **The element is not in the list.** The list is closed. Use a code block.

Back to [Get started](start.md)
