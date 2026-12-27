# Example aircraft

A twin-engine fly-by-wire transport. Everything in it is invented: there is no real supplier, part or person.

This folder is the earlier example (ADC-1, DCU, EICAS, FCC-A, FCC-B and their buses) with a full aircraft added beside it.
The earlier records are unchanged, but for the ports and connectors that some of them got. So are the history up to r119
and the baselines 2.2 and 2.3.

## What is in it

- 60 installed LRUs from 46 descriptions, 57 buses, 444 signals, 123 messages.
- ARINC 429 (high and low speed), CAN, CAN FD, FlexRay, Ethernet, RS-422, discrete wires and analog links.
- Four flight control computers that each read three air data units, and five actuator control units fed over FlexRay and CAN FD.
- ADAHRS-3 stays on revision 1.0 of its description, so it sends no wind.
- FCC, PFD and EEC software variables for every signal and path, a hardware-in-the-loop rig, a flight test recorder and one configuration.
- CMC-1 and FDR-1 also listen to the EICAS crew alerts, which ties the new aircraft to the earlier example.
- FQC-1 and RA-3 are a backup source of fuel quantity and radio height for FCC-A, FCC-B, EICAS and DCU, apart from FQMS-1,
  RA-1 and RA-2. Ten signals go both on CAN-B and on ARINC 429 (A429-FQC, A429-RA3). EICAS and both flight control computers
  have software names for both paths. These four earlier LRUs and their three LRU types got ports and connectors for it.
- Two-way CAN: the port on which RA-3 sends its height on CAN-B also receives the test command that FCC-A sends there.

## History

| Revision | What |
| --- | --- |
| r120 | Signals, buses and LRU descriptions |
| r121 | Air data and inertial, flight controls, powerplant installed |
| r122 | Aircraft systems and avionics installed |
| r123 | Pins, wiring and software variables |
| 3.0 | Release of the full aircraft, with no errors |
| r124 | The problems below are added |
| r125 | FQC-1 and RA-3 on CAN-B and ARINC 429, their four receivers, and the test command back over CAN |

## Problems that are there on purpose

Open the Checks screen. These are on purpose, one of each kind:

| Level | Rule | What | Where to look |
| --- | --- | --- | --- |
| Error | specified-delay | [Flap Surface Position] is asked for within 10 ms and sent at 20 Hz | Signals, or Connections, A429-SFCC |
| Error | instance-input | PFD-2 needs the height of RA-1 and has no source | Installed LRUs, PFD-2, Receives |
| Error | bus-load | FR-FCS carries 30% with a limit of 25% | Connections, FR-FCS |
| Error | encoding | [Cabin Altitude] needs steps of 1 ft and the field has steps of 5 ft | Connections, CAN-ENV |
| Error | address-reused | FPC_Pumps and FQMS_Quantity use one identifier | Connections, CAN-FUEL |
| Error | instance-input | FWC-1 and FWC-2 expect FPC_Pumps on 0x0AD and it comes on 0x0AB, because of the identifier that is used twice | Installed LRUs, FWC-1, Receives |
| Error | pin-reused | Two pins of one connector of LGCU-1 have one signal name | Connections, pins of LGCU-1 |
| Warning | path-lost | FDR-1 is unplugged from FR-FCS, and the recorder still names that path. CAN FD still brings it | Routing, ACE_RD_Feedback |
| Warning | unmapped | PFD-2 has one signal without a software variable | Signal bindings, PFD-2 |
| Warning | ports-without-pins | CMS-1 has no connector | Connections, pins of CMS-1 |
| Warning | instance-group | ADAHRS-3 is on an older revision than the other two | Installed LRUs, ADAHRS-3 |

## Other findings

These warnings come with the earlier example: names not assigned to a path (ADC-1 and EICAS), and paths of DCU without a
software variable. In all: 7 errors, all on purpose, and 7 warnings (4 on purpose). Version 0.0.30 shows 6 errors: it does
not compare what an LRU expects with what is sent.

Signal and discrete names, figures and part types are examples, not data of any aircraft.
