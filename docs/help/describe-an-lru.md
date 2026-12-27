# Describe an LRU

At the end you have the description of a standby attitude unit, with one port and three ARINC 429 words.

A **description** says what one kind of LRU is: its part number, its ports, what it sends and what it needs. It is not in the aircraft yet, and it needs no bus.

## Before you start

- The sample aircraft is open. See [Start here](start.md).
- Open the file `supplier/borealis-ah3-labels.csv` from the folder of the sample, in VS Code or in a spreadsheet program. It is the supplier's table for the AH-3, the sister unit. We take two of its rows for our AH-4.

## Enter the part and its port

1. Press **Descriptions** in the bar.
2. Press **Add a description**.
3. Press **Start with the part and its ports**.
4. Type the **Name** `AH-4 Standby Attitude Unit`, the **Manufacturer** `Borealis Instruments` and the **Part number** `BI-AH4-01`.
5. Press **Add port**.
6. Enter the port ID `A429-TX1` and choose the protocol ARINC 429.
7. Choose the direction Transmit and enter the supported rate `100000`. This is in bit/s.
8. Press **Apply**.

![The part number and one ARINC 429 port that transmits](pictures/describe-part-and-port.png)

## Paste words from a table

1. Press the tab **Sends**.
2. Beside the port, press **Paste rows**.
3. In the file, copy the row that begins with "Parameter" and the two rows below it, Pitch Angle and Roll Angle.
4. Paste them into the large field.
5. Look at the column **Bits in the word**. Both rows should say 14 to 28, sign 29.
6. In **Name of the new message**, replace the name with `AH4_ATTITUDE`.
7. In **Subsystem**, choose Navigation.
8. Press **Apply 2 signals**.

![The pasted rows, with a choice above each column that says what it is](pictures/describe-paste-rows.png)

## Type one word

The AH-4 sends one word that is not in the file.

1. Beside the port, press **Add word**.
2. Enter label `332`, rate `50`, first data bit `15` and scale `0.001`. Leave SDI and SSM empty.
3. Enter the new signal `Lateral Acceleration`, choose the type **Number (float)**, and enter unit `g`, minimum `-4`, maximum `4`.
4. Open **Requirements (optional)**. Enter required rate `25`, required resolution `0.01`, specified delay `25` and end-to-end limit `100`.
5. Press **Apply**.
6. Press **Save** at the top.

You should see three words, 0324, 0325 and 0332, and **Nothing missing**.

![The three words of the unit with their bits](pictures/describe-sends.png)

## Other ways in

- **The whole file of the supplier:** press **Import spreadsheet** and choose it. The first step says where each column goes. Choose the port and press **Open in Paste rows**. **Continue without the words** reads the signals only.
- **A workbook with LRUs, messages and signals:** press **Import spreadsheet**. See [Spreadsheets](../spreadsheet.md).
- **Values of many signals at once:** press **Signals**, select rows with Shift, then press **Edit several...**. Type one value, or paste a table. You see old and new values before you apply.
- **A DBC file:** press **Aircraft**, **Connections**, then **Import DBC**. Its nodes become LRUs in the aircraft, not descriptions. See [DBC files](../dbc.md).

## If it does not work

- **"A number ends at bit 28."** A column is read as the wrong thing. Look at the choices above the columns with the bits. Where the program is not sure, it asks you whether a column is a number of bits or a position.
- **"Discard the edits?"** You leave a form that is not saved yet. Press **Keep editing**, and then **Apply**.
- **The signal has no delay requirement later.** Enter the requirements before you commit. After a commit, a new signal takes the place of the old one. The form lists what goes to the new signal, also the names in software, before you apply it.

Next page: [Install and connect](install-and-connect.md)
