# ICD Generation Tool Requirements Set

There shall be three layers in the tool: [Device], [Logical Layer], [Physical Layer]
[Device] specifies an end point LRU/Device.
[Logical Layer] defines the signal, data type, frequency, update, time delay, bandwidth, signal description, etc.
[Physical Layer] Defines how a signal on the logical layer is physically realized. It includes resolution, bits, data packing. There are subcomponents to this - specification of how [Logical Message] is put on the wire, what the physical wire interface. This needs to support [CAN], [A429], [ETHERNET], [CAN FD], [FLEX RAY], [RS-422], [DISCRETE], etc. The framework must be extensible.

The tool must suppot graphically visualizing a message structure.

The tool must support defining which LRU's publish and which LRUs subscribe to a given logical message. This should be doable via a graphical interface (React Native Possibly?) 

The graphical interface shall be developed as a vscode / positron plugin. 

The interfaces shall be written into a multi user/queryable database.

The tool shall support revision control. We need to see what changed and why (change messages). 

Each interface and message shall be have a unique ID such that it can be tied into requirements databases.

At the lowest level, the tool shall support mapping Logical Messages into software requirements / specifications within a given LRU's software. This information will be unique to a given LRU.