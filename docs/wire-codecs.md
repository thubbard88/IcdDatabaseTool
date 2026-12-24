# Wire codecs

The headers on the Code screen hold **decoded values**. A wire codec is the code between those values and the bytes on the bus. It is generated as C99 that also compiles as C++, as an option that is off unless you choose it.

This page says what the generated code does. The same rules hold for everything else that is made from the description of a frame below.

## What is covered

| Bus | What the codec makes |
|---|---|
| CAN, CAN FD | The payload bytes. Not the ID, the length code, the checksum or stuff bits, which the controller adds |
| ARINC 429 | The whole 32-bit word: label, SDI, data, SSM and parity |

Any other bus is refused. So is a frame that is incomplete, and the reason is given. An incomplete frame gives no code. If one frame of a bus is refused, the files of that bus say so at the top and stop the compiler with `#error`. Define `ICD_WIRE_ALLOW_INCOMPLETE` to look at the rest anyway. A release does not write such files.

A frame is refused when, among others:

- the headers of decoded values leave it out or mark it as a draft
- the size of the payload is not set, is not one that the bus can send in one frame, or is smaller than the layout. A payload that needs several frames is never treated as one
- the byte order is not recorded for a value that spans bytes, or the bit numbering for a value that does not fill its bytes
- two values use the same bit
- a field on the wire has no code entry, so nobody has said what is sent there
- a raw type is too small for its bits, or an engineering type cannot hold what the bits can say
- a value of more than 53 bits is scaled, because a `double` does not hold it exactly
- parity of an ARINC 429 bus is not `Odd` or `Even`, or the word has no label in bits 1 to 8 or no parity in bit 32

## One description of a frame

`wireFrames(project, bus)` in `src/webview/lib/codec/wireFrames.ts` is the only place that reads a layout for this. Generators use what it returns and never the layout.

A frame has its IDs, its name in code, protocol, address, length in bytes, fields, and the bits that nothing uses. A field has:

| Part | Meaning |
|---|---|
| `bits` | Where each bit of the value is on the wire, **least significant first**. This settles byte order and bit numbering for good |
| `order` | `little` or `big` for a value that spans bytes on CAN, for formats that want the word |
| `raw` | `unsigned`, `signed` (two's complement) or `float` (IEEE 754), and the type that holds it |
| `value` | Type of the engineering value |
| `scale`, `offset` | Engineering value = count × scale + offset |
| `range` | First and last count that stand for the functional range of the signal, if it has one |
| `limits` | The same for a raw `float` or `double`, as raw values |
| `values` | For an enumeration: every count that has a meaning |
| `invalid`, `reserved` | Counts that say the value is not valid, and counts that are set aside |

**Positions.** On CAN, position `p` is bit `p % 8` of byte `p / 8`, where bit 0 of a byte is the least significant. This is the numbering of DBC files. On ARINC 429, position `p` is bit `p + 1` of the word, and bit 1 is sent first.

**Not used.** Bits that no field has, and ARINC 429 pad bits, are sent as 0. They are not looked at when received.

## Two layers

For a frame `AirData_Status` on `CAN-A`:

| Function | From | To |
|---|---|---|
| `icd_can_a_AirData_Status_to_raw` | engineering values | counts |
| `icd_can_a_AirData_Status_pack` | counts | bytes |
| `icd_can_a_AirData_Status_unpack` | bytes | counts |
| `icd_can_a_AirData_Status_from_raw` | counts | engineering values |
| `icd_can_a_AirData_Status_encode` | engineering values | bytes, through both layers |
| `icd_can_a_AirData_Status_decode` | bytes | engineering values, through both layers |

The struct of counts ends in `_raw_t` and that of engineering values in `_eng_t`. Neither is an image of the bytes. The **raw layer** only knows bits: it passes on every count that fits, also an invalid one. The **engineering layer** knows what counts mean.

Each function returns an `icd_wire_status_t`. Unless it is `ICD_WIRE_OK`, **nothing is written** to the output. The last argument can be `NULL`; otherwise it receives the number of the field that was refused, counted from 0 in the order of the struct, or `ICD_WIRE_NO_FIELD`.

| Status | Meaning |
|---|---|
| `ICD_WIRE_OK` | Done |
| `ICD_WIRE_NULL` | A pointer is `NULL` |
| `ICD_WIRE_LENGTH` | The wrong number of bytes |
| `ICD_WIRE_PARITY` | An ARINC 429 word with the wrong parity |
| `ICD_WIRE_LABEL` | An ARINC 429 word with another label |
| `ICD_WIRE_RANGE` | A value out of range |
| `ICD_WIRE_NAN` | Not a number |
| `ICD_WIRE_UNDEFINED` | A count that the enumeration does not list |
| `ICD_WIRE_RESERVED` | A value that would be sent as an invalid or reserved count |
| `ICD_WIRE_NO_INVALID` | The value is marked as not valid, but the design has no count that says so |

## Rules

**Rounding.** `(value − offset) / scale` is worked out in `double`, then rounded to the nearest count. A tie goes away from zero: 2.5 becomes 3 and −2.5 becomes −3.

**Out of range.** The count is what has to be in range, after rounding. The range is the functional range of the signal, rounded outwards to whole counts. Without one it is all that the bits can hold.
- When sending, a value out of range is refused. With the option **clip**, the nearest end of the range is sent instead, also for an infinite value.
- When received, it is always refused. Clipping would hide a fault of the sender.
- The raw layer refuses a count that does not fit its bits. It never cuts or clips one.

**Not a number.** Always refused, also with clip.

**Invalid and reserved.** A field that has such counts gets a second member, `<name>_valid`.
- Received, either kind gives `ICD_WIRE_OK` with `_valid` false and the value 0. Look at `_valid` before you use the value.
- To send "not valid", set `_valid` to false. The first invalid count of the design is sent. If it has only reserved ones, the call is refused.
- With `_valid` true, a value that comes out as an invalid or reserved count is refused.

**Enumerations.** A count that the enumeration does not list is refused in both directions. A value marked as reserved in Signals is a reserved count. The type is an integer with a constant for each value, because a C++ `enum` that holds another value would be undefined behaviour. A `bool` is 0 or 1; if it has more than one bit, any other count is refused.

**Length.** `unpack` and `decode` want exactly the length of the frame. A shorter and a longer one are both refused. `pack` and `encode` want a buffer of at least that length and write exactly that many bytes.

**Counters and checksums.** The design has no rule for how they are worked out. One that has a code entry is an ordinary field that your software fills and checks. One without is a reason to refuse the frame.

## ARINC 429

The word is a `uint32_t` with bit 1 in its least significant bit. How your interface card stores it in memory is not covered.

- **Label.** The label is sent with its most significant digit first, so bit 1 is the *most* significant bit of the label. Label 206 (octal) is `0x86`, and the low byte of the word is `0x61`. Many interface cards turn the label round themselves. For those, choose the option **label as a number**, and the low byte is `0x86`.
- **Parity.** Worked out over all 32 bits, as the `Parity` setting of the bus says. When received, it is checked before anything else. If your card uses bit 32 for something else, restore the bit first.
- **SDI and SSM.** Passed on as the counts the layout defines. The design does not say which SSM means what, so the codec does not judge it: **a word whose SSM says "failure warning" or "no computed data" decodes with `ICD_WIRE_OK`**. Your software has to look at the SSM.
- **Numbers.** Two's complement (BNR), with bit 29 as the sign. BCD is not covered.

## The code

- No allocation, no global data, no recursion, and no library calls except `memcpy` for a raw `float` or `double`.
- Bytes are put together with shifts. No struct is cast to bytes, and nothing depends on the byte order of the computer.
- Needs exact integer types of 8 to 64 bits, IEEE 754 `float` and `double`, and arithmetic that respects NaN. The code stops the compiler when it can tell that one is missing, such as with `-ffast-math`.
- Tested with Clang and GCC on 64-bit computers. Not with Visual C++, a compiler for a flight computer, or a 16-bit or big-endian target.
- Input and output must not overlap. Every member of a struct has to be set before it is passed in.

## The files

| File | Holds |
|---|---|
| `icd_can_a_codec.h` | Types, constants and functions |
| `icd_can_a_codec.c` | The code |
| `icd_can_a_codec_vectors.json` | Where each field is, and test vectors: nominal, limits and errors |

All of them name the source with its checksum, the version of the generator, and the options. The same source, version and options give the same bytes. There is no date in them.

The expected results in the vectors come from a second implementation in the workbench, not from the C code. It reads the **same description of the frame**. The vectors therefore show that the code was generated, compiled and run correctly. They do not show that the design is what you meant, or what the other end of the bus does.

## Before you rely on it

The workbench is not a qualified tool, and the generated code is not certified for anything. What was tested is listed in `test/codec*.test.ts`: the code is compiled as C99 and C++ with all warnings as errors, run with checks for memory errors and undefined behaviour, and compared with bytes worked out by hand, with bytes from the Python package cantools for CAN, and with a reference that shares no code with the generator.

It is still for you to:

- run the vectors with your own compiler, options and target
- compare bytes with the real device or its documentation
- review the code and test it to the level your project asks for. If you take credit for the generator under DO-178C, DO-330 says what that needs
- handle time-outs, stale data, counters, checksums and the SSM
