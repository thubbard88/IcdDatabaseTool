# What the analyses work out, and what they do not

This page is for the engineer who uses a figure from the workbench, and for the person who checks its methods. For each analysis it gives the equation, what it assumes, where it holds, what is only an estimate, what is not judged, and the reference that it is tested against.

**The workbench is not a qualified tool.** Its results support a review and do not replace one. The tests below were written by the same project that wrote the workbench. Nobody independent has signed off the methods yet: see [For the independent reviewer](#for-the-independent-reviewer).

## The words for a result

| Word | Means |
|---|---|
| Bounded, proven | No slower case exists **under the assumptions of that analysis on this page** |
| Estimated | A figure that a real case can exceed. It never counts as a pass |
| Incomplete, unassessed | An input is missing or cannot be right. The known part is shown as "at least". It never counts as a pass |
| Overloaded | No finite figure exists |

A missing input is never taken as zero. A known part that is over the limit already is late, whatever is missing.

## Length of a frame

| Bus | Time of one transfer | Counted | Not counted |
|---|---|---|---|
| CAN | (55 + 10n) bits with 11-bit IDs, (80 + 10n) with 29-bit, n data bytes | The most stuff bits any content can need, and the 3 bits between frames | Error and overload frames |
| CAN FD | 11-bit: 33 bits at the nominal rate + (35 or 40 + 10n) at the data rate. 29-bit: 57 + (34 or 39 + 10n). The larger number is for more than 16 bytes | The same. The payload is rounded up to a size that CAN FD has | Error frames. Rate switching is assumed to be on |
| ARINC 429 | 32 bits + the gap, 4 bits or more | | A sender that leaves longer gaps than the one entered |
| Ethernet | 8 + frame + 12 bytes, where the frame is padded to 64. UDP over IPv4 adds 28, a VLAN tag 4 | Preamble, headers, check sum, gap | Switches, cables, IP options, fragments |
| RS-422 | bytes × (start + data + parity + stop bits) | | Any pause between bytes |
| FlexRay, static segment | The slot of the schedule | | Dynamic segment, symbol window |

**Holds** for the nominal bit rate. Clock tolerance is not added: real oscillators are off by up to some tenths of a percent, and low-speed ARINC 429 may run from 12 to 14.5 kbit/s. Enter the slowest rate if that matters.

## Bus load

Load = sum of (time of a frame × frames per second). A message that several LRUs send counts once for each of them. On FlexRay it is the share of static slots in use. If a payload size is missing, the load says that it is understated.

It is an average over a long time. A load below the limit says nothing about the delay of a frame.

## Longest time on the bus

### CAN and CAN FD, with an ID for every frame: a proven bound

The analysis of Davis, Burns, Bril and Lukkien (2007), for frame *m* with the frames *hp* of higher priority:

- Blocking *B*: the longest frame of lower priority, which may just have started.
- Busy period: t = B + Σ ⌈(t + J) / T⌉ C over *m* and *hp*.
- For each instance q in the busy period: w = B + qC + Σ<sub>hp</sub> ⌈(w + J + one bit) / T⌉ C.
- Bound = the largest J + w − qT + C over all q.

C is the length of a frame, T its period, J its jitter. All instances in the busy period are worked, because the first is not always the slowest.

**Assumes, and holds only while:**

- the bus has **no errors**. One error costs up to 31 bits and the frame that is sent again, and that is not in the bound;
- every node offers its most urgent frame first. A controller or driver that queues frames in the order of arrival breaks the bound;
- every frame on the bus is in the project, and none is queued more often than its rate and jitter say;
- the ID decides the order. A stored priority never overrules it.

**No bound, with the reason shown:** an ID that is missing, used twice or not allowed; a payload that is missing or does not fit one frame; several LRUs that send the same frame; a number that cannot be right. A doubt about one frame takes the bound from every frame on that bus. At 100% load or more there is no finite figure.

### FlexRay static slots: a proven bound

Bound = repetition × cycle + slot length + jitter. It assumes that a frame queued before its slot starts still makes that slot, that it is queued no more often than its slot comes round, and exact clocks. The 0.15% that the specification allows a clock is left out.

### A frame that is alone on its bus

Bound = its length + its jitter, for a sender that starts at once. On Ethernet it holds for a direct link without a switch.

### Everything else: an estimate

ARINC 429, Ethernet and RS-422 do not record in which order a sender takes its frames, so every other frame is counted once ahead of this one. Jitter and frames that repeat meanwhile are not counted, so **the real delay can be longer**. Frames with a stored priority and no ID get an estimate by those priorities.

Bus types that a project defines itself follow what is entered for them, and have no reference case here.

## End-to-end delay and margin

Slowest = D + wait for the bus + Transmission Time + Tr + k × (Tf + Tr). Nominal = D + Transmission Time + Tr / 2 + k × max(Tf, Tr). Margin = limit − slowest.

Transmission Time is the frame's bits divided by the bit rate. It has one value, the same nominal and slowest.

D is the specified delay of the signal, entered and not worked out; it covers everything in the publisher, also the wait for the next transmission. Tf is the frame period, Tr the period in which the receiver reads, and k the delay of the sampling method in samples: 0 for a hold, 1 for interpolation.

Frames and readings are not in step. A new value can just miss a reading, so two values that a receiver uses can be Tf + Tr apart.

**Assumes** that the publisher keeps D, and that the reading task runs exactly at its rate. **Not counted:** jitter of that task, processing in the receiver, gateways, lost frames. The delay is not the age of the data since it was measured: the sensor comes before D.

A margin of zero passes. Differences below 0.000001 µs are taken as rounding.

On an analog link the delay is the sum of the figures stated for each end. Only figures from a datasheet make it a bound; one that is measured or assumed makes it an estimate.

## Largest value error from sampling

With S the fastest change of the signal and Δ = Tf + Tr, or on an analog link the sum of the periods of all samplers on the path:

| Method | Largest error |
|---|---|
| Hold | S × Δ |
| Nearest sample | S × Δ / 2 |
| First-order hold, linear interpolation | b × Δ² / 8 |
| Predictive first-order hold | b × Δ² |

b is how sharply the signal can bend: 2πf × S, or (2πf)² × half the range if that is less, with f its bandwidth.

**Holds** if S and f are true for the signal, and if a method that draws lines knows when each sample was taken. A method that waits is compared with the signal at the earlier time that its value stands for.

**Not in it:** how far the signal moves while a value travels (S × that time, for a hold), noise, rounding, lost frames. The average is worked with the same Δ and is on the high side for methods other than a hold. The cap at the range is a convention. This error decides no pass or fail.

## Encoding

A field fits when both ends of the range are within what its counts can hold, and one count is no larger than the resolution asked for. Both are compared with a slack of a millionth of a count, for scales such as 0.001 that binary numbers cannot hold exactly. Rounding to the nearest count is then off by at most half a count. A sender that cuts off is off by up to a whole one, which is not checked. A step that is coarser than required can be saved, as it is what the LRU sends; Checks reports it with both figures and names the receivers. It does the same for a rate that is slower than required. A scale that does not hold the range is refused by the forms. The review of a supplier's workbook lets a person take it into a draft. Checks reports it as an error, also for the newest revision of a description while no bus carries the message.

ARINC 429 BNR: two's complement with the sign in bit 29 and the highest data bit in bit 28. Where the resolution would need more than 18 data bits, the range is kept and the count doubled until it fits.

Without a range, a resolution or a code entry the encoding is unassessed. There is no BCD encoding to choose, and the meaning of status bits is not judged here. It is compared where a receiver says what it expects.

## Analog error budget

Worst case = the plain sum of all terms at both ends and the link. It decides the result. The root of the sum of squares is shown beside it and holds only for independent terms.

Quantization is half an LSB for a converter that rounds, and up to one LSB where the signal comes near the top of the range, because the top code stands for one LSB less than full scale.

**Within the accuracy** needs every term to be stated, and every one of them to be a datasheet limit. With a figure that is measured or assumed it is an estimate, not a pass. Over the accuracy is over, whatever it rests on.

**Not a hard limit:** noise is counted at 3 sigma, so about 3 samples in 1000 are beyond it. **Not in it:** ageing, interference, ground offsets, crosstalk between channels, and the error from sampling.

## How it is checked

`test/reference/` holds references that were written from the sources below, before the code was read. They import nothing from `src/`. The tests run with every change, in CI. All random cases have a fixed start, so they are the same each time.

| Analysis | Test | Reference case | Tolerance |
|---|---|---|---|
| CAN, CAN FD length | `verifyCan` | Published formulas; 20 000 classic frames built bit by bit with check sum and stuff bits | Equal; never shorter than a real frame |
| CAN response time | `verifyCan` | Published example: 2, 3 and 3.5 ms, where the second instance is the slowest. 750 random networks, load 0.3 to 0.99, jitter up to three periods, against the reference and a simulation | 1 part in 10⁹; a simulated frame is never slower |
| From the project to the bound and the load | `verifyCan` | CAN and CAN FD, 11 and 29 bits, 160 random networks | 10⁻⁸ ms, 10⁻⁸ % |
| One error on the bus | `verifyCan` | Shows that the bound **is** exceeded, and by no more than the published error term | |
| ARINC 429, Ethernet, RS-422 length | `verifyBuses` | Formulas above | 10⁻⁹ ms. A small tagged Ethernet frame may be 4 bytes above the shortest |
| FlexRay bound | `verifyBuses` | Simulation of 200 schedules with jitter | Never exceeded |
| Delay, margin, missing inputs | `verifyBuses` | Sum worked by hand for five methods and three rates | 10⁻⁹ ms |
| Sampling error and reconstruction delay | `verifySampling` | Simulation of one to three samplers out of step | Never exceeded; a hold comes within 10% |
| BNR, scale and offset | `verifyEncoding` | 2000 and 4000 random encodings, sent and read back | Half a count + a millionth |
| Analog budget | `verifyAnalog` | A converter stepped through eight values per code | 0.01 LSB |
| Load of ARINC 429, Ethernet, RS-422 and FlexRay | `verifyHand` | Arithmetic written out from the frame layouts | 10⁻⁹ % |
| Estimate on a bus that records no order | `verifyHand` | Three ARINC 429 words added by hand | 10⁻⁹ ms |
| FlexRay frame length | `verifyHand` | Counted from the parts of a frame, 10 bits for each byte | Equal |
| Analog budget and delay, one input | `verifyHand` | Every term and time worked from the stated figures | 10⁻¹² V, 10⁻⁹ ms |

The cases of `verifyHand` are in the test itself. They rest on the same general knowledge and equations as this page, and whoever wrote them had read the code.

Errors found this way, and now tests: a stored priority that overruled the ID, a second sender counted once, a payload too long for one frame, half an LSB at the top of a converter, the larger of two periods in place of their sum, and an accuracy passed on assumed figures.

### Not checked against an independent case

- The shortest FlexRay slot, beyond holding its frame and the idle bits: the margins for clocks and action points are from the specification named in `src/core/protocols/flexray.ts`, which the references do not restate.
- How close an estimate is to a real delay. They are labelled, and no claim is made.
- Bus types defined by a project, fault behaviour of analog links, filters, and loop compliance.
- Anything against measurements on a real bus.

### Sources

- R. Davis, A. Burns, R. Bril, J. Lukkien, "Controller Area Network (CAN) schedulability analysis: Refuted, revisited and revised", Real-Time Systems 35, 2007, doi 10.1007/s11241-007-9012-7. The article itself could not be had freely. The equations and the example were taken from [the lecture by R. Davis](https://www-users.york.ac.uk/~rd17/papers/CESEC_CAN.pdf).
- [Ikumapayi et al.](https://par.nsf.gov/servlets/purl/10498715), response times of CAN FD: frame lengths and the term for errors.
- F. Hartwich, [CAN with flexible data-rate](https://www.can-cia.org/fileadmin/cia/documents/proceedings/2012_hartwich.pdf), 2012.
- AIM, [ARINC 429 tutorial](https://www.aim-online.com/wp-content/uploads/2019/07/aim-tutorial-oview429-190712-u.pdf): word, gap, BNR.
- RFC 768 and RFC 791 for UDP and IPv4 headers.

ISO 11898-1, ARINC 429, IEEE 802.3 and TIA-422 were **not** read. The Ethernet and serial figures, and the sampling equations, are general knowledge worked out again by hand and by simulation. A reviewer with access should compare them.

## For the independent reviewer

The review has to be done by someone who did not write the workbench or these references. It is open in issue #180.

1. Read each section above against the sources, ISO 11898-1, ARINC 429 and IEEE 802.3 above all. Does each equation match, and is an assumption missing?
2. Read `test/reference/`, about 300 lines, and the expected figures in `test/verifyHand.test.ts`. Are they right by themselves, with nothing taken from `src/`?
3. Run `npx vitest run test/verifyCan.test.ts test/verifyBuses.test.ts test/verifySampling.test.ts test/verifyEncoding.test.ts test/verifyAnalog.test.ts test/verifyHand.test.ts`.
4. Work one frame of a real project by hand, or measure it, and compare.
5. Do the assumptions hold for your buses? Ask above all about errors, transmit queues that are first in, first out, and traffic that is not in the project.
6. Is it right that an error-free bound may be called proven, that noise counts at 3 sigma, and that clock tolerance is left out?

Record in the issue: name, role, date, version and commit, what was read, what was run, findings, and for each analysis "accepted", "accepted with limits" or "not accepted".
