# Name software variables

At the end every signal of the desktop SIL has a variable, and you have a connection plan for it.

A **software endpoint** is a program with its own names for the signals: the flight software, a SIL, a HIL, an iron bird or a recorder. A **configuration** says which program each LRU runs in one test setup. The sample has three: Desktop SIL, HIL bench and Iron bird.

The names of the flight software are in the ICD, and they are reviewed and released with it. The names of all others are kept beside the ICD: a change there changes no revision.

## Before you start

PFD-1 and PFD-2 read AHRS-2. See [Subscribe to signals](subscribe.md).

## Name one variable

1. Press **Aircraft**, then **Installed LRUs**, then AHRS-2.
2. Press **See its software variables**.
3. In the row Pitch Angle and the column SIL, press **+ Add variable**.
4. Type `sil.ahrs_2.pitch_angle` and press Enter.

You should see the name with its type and unit. They come from the ICD.

![The variables of AHRS-2, with one name in the column SIL](pictures/software-lru-page.png)

## Name many variables

1. Press **Software**, then **Endpoints**, then SIL. The page says that 8 signals are open in Desktop SIL.
2. Press **Fill many…**.
3. In **At the LRU**, choose PFD-1.
4. In **Pattern**, replace what is there with `sil.{lru}.{from}.{signal}`.
5. Read the names in the table, and press **Apply 3 variables**.
6. Do steps 2 to 5 again for PFD-2, with the same pattern.
7. Press **Fill many…** again. Choose AHRS-2 and enter the pattern `sil.{lru}.{signal}`.
8. Press **Apply 2 variables**.

You should see "No signal is open in Desktop SIL".

![Three new names for PFD-1, made from a pattern](pictures/software-fill-many.png)

Names from a spreadsheet can be pasted too. Select the first cell on **Signal bindings** and paste one column. Valid names for empty cells are written at once. Otherwise you see the old and new names first, and **Paste into** writes them.

## Add an endpoint

1. Press **Software**, then **Endpoints**.
2. Press **+ Add endpoint…**.
3. Press **+ Integration bench**.
4. In **Start from**, choose the names of SIL. This makes a copy of them.
5. Press **Add 1 endpoint and show it**.

A recorder or a bench of your own is added in the same way.

## Check and export

1. Press **Software**, then **Signal bindings**.
2. In **Configuration**, choose Desktop SIL.
3. Press **Check connections**.
4. Press **Export connection plan**, and choose where to put the file. It says which variable is connected to which. See [Connection plan](../connections.md).
5. Press **Save** at the top.

You should see "Ready." after step 3. A warning about the serial link SER-LGCU can stay: its encoding is not in the sample.

## Blocks

Press **Software**, then **Blocks**. The diagram shows what is inside one parent block. Double click a parent block to see inside it, and click a block or a line to read its values. Press **List** for the same as tables, and **Diagram** to go back. **Fit** shows it all. **Add block** starts a change. **Types** shows the structs, enumerations and other types of the blocks, and where each is used. Select several blocks with Shift and a click, or Shift and Space, and **Put into a new parent**, **Copy** or **Duplicate** them. **Move to** takes one block to another parent. A copy owns no low-level requirement.

## If it does not work

- **"Not ready."** A signal has no name in the endpoint of one LRU. The line names the signal and the LRU. Press **Resolve** beside it.
- **An endpoint has names, but the configuration does not use them.** No LRU runs it there. Press **Edit configurations** and set what each LRU runs as.
- **Checks still says that signals are not mapped to Flight software.** Press **Open** in that warning. **Fill many** opens at Flight software. It can name more than the warning counts, because the warning counts signals only, and **Fill many** names discretes too.

Next page: [Check](check.md)
