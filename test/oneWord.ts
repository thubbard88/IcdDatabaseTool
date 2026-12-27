const SAID: [RegExp, string][] = [
  [/· draft, /g, '· provisional, '],
  [/, draft link\b/g, ', provisional link'],
  [/ subscribes to it\./g, ' is a receiver of it.'],
  [/ subscribe to it\./g, ' are receivers of it.'],
  [/\bNew realization\./g, 'New on this bus.'],
  [/ subscribes but is on no bus that carries this message\./g, ' is a receiver of it, but is on no bus that carries this message.'],
  [/ subscribes but its port on (.+?) can only transmit\./g, ' is a receiver of it, but its port on $1 can only transmit.'],
  [/ subscribes, but none of the paths/g, ' is a receiver of it, but none of the paths'],
  [/ subscribes on (.+?), but /g, ' can receive on $1, but '],
  [/\bIt reaches no subscriber on\b/g, 'It reaches no receiver on'],
  [/\bwhere no subscriber can receive it\./g, 'where none of its receivers can receive it.'],
  [/\bPublished but no LRU subscribes\./g, 'Published but no LRU is a receiver of it.'],
  [/\bevery subscriber\b/g, 'every receiver'],
  [/\bpublisher to subscribers on its link\b/g, 'publisher to receivers on its link'],
  // Not in the ID of a finding, which keeps the old words.
  [/(?<!\/)\bRefers to device\b/g, 'Refers to LRU'],
  [/(?<!\/)\bMore than one device has\b/g, 'More than one LRU has'],
  [/,"Devices",/g, ',"LRUs",'],
  // The screen Connectors is a part of Connections (issue 307).
  [/ on Connectors\./g, ' on Connections.'],
  // Buses and Connectors are one screen, in the CSV of Checks (issue 307).
  [/"(Buses|Connectors)"(?=,"[^"]*","[^"]*","[^"]*","[a-z-]+:)/g, '"Connections"'],
  // The screen is called Installed LRUs (issue 307).
  [/,"LRUs",/g, ',"Installed LRUs",'],
  [/\b(\d+) device(s?)\b/g, '$1 LRU$2'],
  [/\bOnly one device is attached\b/g, 'Only one LRU is attached'],
  [/\bno device subscribes\b/g, 'no LRU is a receiver of it'],
  [/\bjoins this device to\b/g, 'joins this LRU to'],
  // The screen that a finding leads to, in the CSV of Checks (#278).
  [/"Software"(?=,"[^"]*","[^"]*","[^"]*","(?:unmapped:|reference:Mapping ))/g, '"Signal bindings"'],
  // Review point 9: "sends" and "sender", "receiver" and "required". Only in sentences: keys and IDs keep the old words.
  [/^Publisher$/g, 'Sender'],
  [/\b(\d+) publishers\b/g, '$1 senders'],
  [/(?<=\s)publishes\b|\bpublishes(?=\s)/g, 'sends'],
  [/(?<=LRUs |does not )publish\b/g, 'send'],
  [/\bPublished(?= but| on )/g, 'Sent'],
  [/(?<=\s)published by\b/g, 'sent by'],
  [/\bNo publisher\b/g, 'No sender'],
  [/\bno publisher\b/g, 'no sender'],
  [/(?<=\s)publisher(s?)\b(?!-)/g, 'sender$1'],
  // Review 2, point 9: a rate is required, not needed.
  [/\bthe (\d+(?:\.\d+)?) Hz it needs\b/g, 'the required $1 Hz'],
  [/, needs (\d+(?:\.\d+)?) Hz(?= for its delay|[;.])/g, ', $1 Hz required'],
  // Review 2, point 23: what is not proven is said to be an estimate.
  [/by estimate, not proven/g, 'by estimate only'],
  [/limit is proven to arrive in time/g, 'limit arrives in time, and not by estimate only'],
  [/\bThe subscription of (.+?) is kept(?=, though)/g, '$1 stays a receiver'],
  [/\bThe subscriptions of (.+?) are kept(?=, though)/g, '$1 stay receivers'],
];
/** Recorded answers in the words of today (#261). What a warning was accepted on keeps its words, so `evidence` is left as it is. An error cannot be accepted. */
export const inWordsOfToday = <T>(v: T, key = ''): T => (typeof v === 'string' ? (key === 'evidence' ? v : SAID.reduce((t, [was, now]) => t.replace(was, now), v as string))
  : Array.isArray(v) ? v.map((x) => inWordsOfToday(x as unknown))
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, inWordsOfToday(x as unknown, k === 'evidence' && (v as { level?: string }).level === 'Error' ? '' : k)])) : v) as T;
