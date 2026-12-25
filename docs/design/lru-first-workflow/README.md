# Mockups for the LRU-first workflow

Design pictures for issue #307, drawn with the sample project. They show intent, not exact layout. Where a picture and the issue differ, the issue decides.

| Step | Picture | Shows |
|---|---|---|
| 1 | `1-empty-project.png` | An empty project, starting from an LRU description |
| 1 | `1-lru-description.png` | One description: ports, signals in messages, packing per port, state of each message |
| 1 | `1-a429-words-and-bindings.png` | ARINC 429 packing as one row per word, and signal bindings as a column per target |
| 2 | `2-installed-lru.png` | An installed LRU: what comes from the description and what is set here |
| 2 | `2-connections.png` | One screen for buses, links, ports and pins |
| 3 | `3-receives.png` | The messages that reach an LRU, with both layers |
| 3 | `3-hard-block-and-names.png` | A message that is not defined cannot be ticked; names in the receiver |
| 3 | `3-subscription-compared.png` | One subscription: what the receiver needs beside what the sender sends |
| 4 | `4-end-to-end.png` | One signal of one LRU from end to end |
