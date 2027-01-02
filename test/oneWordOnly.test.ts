import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSync } from 'vite';
import { expect, it } from 'vitest';

/**
 * One word for each thing (#261). This reads every text in the program, not its
 * comments or names, and finds the words that were given up. Where one of them is
 * right, it is listed below with the reason.
 */

const GONE: [word: string, found: RegExp, instead: string][] = [
  ['device', /\bdevices?\b/i, 'LRU'],
  ['subscriber', /\bsubscrib(e|es|ed|er|ers)\b/i, 'receiver'],
  ['realization', /\brealizations?\b/i, 'frame on a bus'],
  ['transmission', /\btransmissions?\b/i, 'frame, or message on a bus'],
  ['realized', /\b(un)?realized\b/i, 'delivered'],
  ['latency requirement', /\blatency requirements?\b/i, 'specified delay'],
  ['end-to-end latency', /\bend-to-end latency\b/i, 'end-to-end delay'],
  ['End to end', /^End to end$/, 'Completeness'],
  ['reviewed, still open', /\breviewed, still open\b/i, 'looked at, still open'],
  ['draft bus', /· draft|, draft\b|\bdraft (bus|link)\b|^Draft$/i, 'provisional'],
  ['logical draft', /\blogical draft\b/i, 'without a frame yet'],
  ['as a draft', /\bas a draft\b/i, 'kept when you save'],
  ['incomplete draft', /\bincomplete draft\b/i, 'incomplete copy'],
  ['drafts for review', /\bdrafts for review\b/i, 'proposed texts'],
  ['Define (a page)', /\bDefine (Physical Interface|ports of)\b/, 'Open the ports of'],
  ['bus or link', /\bbus(es)? (or|and) links?\b/i, 'bus, buses'],
  ['input', /\binputs?\b/i, 'need'],
  ['inport', /\binports?\b/i, 'in port'],
  ['outport', /\boutports?\b/i, 'out port'],
  ['sub-block', /\bsub-?blocks?\b/i, 'block inside'],
  ['interface header', /\binterface headers?\b/i, 'block header'],
  ['interface', /\binterfaces?\b/i, 'description, of an LRU'],
  ['publisher', /\bpublish(es|ed|er|ers|ing)?\b/i, 'sends, sender'],
  ['listener', /\blisten(s|ed|er|ers|ing)?\b/i, 'receiver'],
  ['subscription', /\bsubscriptions?\b/i, 'receiver'],
  ['needed value', /\bneeded (rate|resolution|range|accuracy)\b|(Hz|the …[^.]{0,6}|finer|faster) needed\b|^Needed$/i, 'required'],
  ['output of an LRU', /\b(no|an|this|the) outputs?\b(?! (buffer|limit|of this model|impedance|filter))|\boutputs? of (a|the|its) description\b/i, 'what an LRU sends'],
];

/** Whole files that are not for reading on a screen, or whose words are a format. */
const FILES: [path: RegExp, why: string][] = [
  [/^src\/core\/report\//, 'The latency report: scripts may read the CSV, and the PDF defines its words.'],
  [/^src\/core\/sheets\/columns\.ts$/, 'Spreadsheet headings and the other names they are read by: the file format.'],
  [/^src\/core\/blocks\/generate\/templates\//, 'Generated C++: a header of a block has the structs In, Out, Inputs and Outputs.'],
  [/^src\/core\/(analogR|r)equirements\.ts$/, 'Generated requirements are a contract for others.'],
  [/^src\/(storage|core\/stored)\/(postgres\w+|protection\/\w+|migrate|oldNames|layout|records|recordFiles|instanceFiles|keyOrder|order)\.ts$/, 'Names in files and in the database.'],
];

const DELAY = '"Transmission" stays where it is a part of a delay: the time of a frame on the wire, or the next sending.';
const STATUS = 'The values of a status, which files and the command line tool give. They are shown through STATUS_WORD.';
const ROLE = 'The value of a role in the impact of a change, which the command line tool gives.';
const SHEET = 'Names the sheet Transmissions of the spreadsheet, which is the file format.';
const EVIDENCE = 'The words an accepted warning was accepted on. New words would reopen it.';
const DRAFT = 'A guided flow that is not applied is a draft.';
const KEY = 'A key that a kept draft holds. It is shown with "LRU".';
const ELEMENT = 'A CSS selector for the HTML element.';
const ELECTRIC = 'An electrical input: a pin and its circuit.';
const SAMPLED = 'All that an LRU reads each cycle, at its sample rate. It is not one need.';
const CALCULATION = 'A value that goes into a calculation.';
const CODE = 'A name in code or a key, not shown.';
const PORTS = 'What the ports of two LRUs can do with each other, or the hardware of a bus. It is not a description of an LRU.';
const SCREEN = 'The name of the screen Analysis › End to end (issue 307), which follows a path. It is not the completeness of a signal.';

/** Single texts: the word, the file ('' for any), the whole or a part of the text, and why it stays. */
const KEPT: [word: string, file: string, part: string | RegExp, why: string][] = [
  ['input', 'src/core/blocks/generate/glue.ts', 'Inputs', CODE],
  ['input', 'src/core/blocks/generate/header.ts', 'Inputs', CODE],
  ['input', 'src/core/blocks/generate/harness.ts', 'Inputs', CODE],
  ['publisher', 'src/core/impact.ts', 'Publisher', ROLE],
  ['output of an LRU', 'src/core/analogCode.ts', 'The output is held', ELECTRIC],
  ['output of an LRU', 'src/core/analogEdit.ts', 'the output can drive', ELECTRIC],
  ['output of an LRU', 'src/core/discreteEdit.ts', 'the output does', ELECTRIC],
  ['output of an LRU', 'src/webview/components/analog/AnalogPanels.tsx', 'the output can drive', ELECTRIC],
  ['output of an LRU', 'src/core/sampling.ts', 'so the output runs', CALCULATION],
  ['publisher', 'src/core/simulation/gaps.ts', /publisher|publishes/, 'A text of the simulation export, a file that other programs read.'],
  ['subscription', 'src/core/softwareCsv.ts', 'column subscription', 'The name of a column of the file.'],
  ['output of an LRU', 'src/webview/components/DelayTable.tsx', 'at the output of a source', ELECTRIC],
  ['input', 'src/webview/components/interfaces/PortTable.tsx', 'last-child input', ELEMENT],
  ['publisher', 'src/webview/components/ImpactPanel.tsx', 'Publisher', ROLE],
  ['publisher', 'src/core/routing.ts', 'Published', EVIDENCE],
  ['subscription', 'src/core/checks/routing.ts', 'subscription', EVIDENCE],
  ['End to end', 'src/core/places.ts', 'End to end', SCREEN],
  ['End to end', 'src/webview/screens/EndToEnd.tsx', 'End to end', SCREEN],
  ['End to end', 'src/webview/components/endToEnd/Mend.tsx', 'End to end', SCREEN],
  ['End to end', 'src/webview/components/endToEnd/Compare.tsx', 'End to end', SCREEN],
  ['End to end', 'src/webview/components/installed/Receives.tsx', 'End to end', SCREEN],
  ['End to end', 'src/webview/components/endToEnd/Delay.tsx', 'End to end', 'The row that is the whole delay of the path, on that screen.'],
  ['transmission', '', 'transmission time', DELAY],
  ['transmission', '', 'Transmission Time', DELAY],
  ['transmission', '', 'Bus access + transmission', DELAY],
  ['transmission', '', 'next transmission', DELAY],
  ['transmission', '', 'the transmission', DELAY],
  ['transmission', '', '− transmission of this frame', DELAY],
  ['realized', 'src/core/interfaces.ts', 'ealized', STATUS],
  ['realized', 'src/webview/components/routing/RoleCell.tsx', 'ealized', STATUS],
  ['realized', 'src/webview/components/interfaces/RouteInspector.tsx', 'Realized', STATUS],
  ['subscriber', '', /subscribe to signals/i, 'The name of step 3 where it is said in full: the how-to page, the link to it and the step of the walkthrough (issue 384).'],
  ['subscriber', 'src/webview/lib/steps.ts', 'Subscribe', 'The name of step 3 of the four steps (issue 307). What an LRU does there is called subscribing; the one that does it stays a receiver.'],
  ['subscriber', 'src/webview/components/installed/Receives.tsx', /subscribe/i, 'Subscribed is a filter and an indicator of step 3 (issue 307, Words). The LRU that does it stays a receiver.'],
  ['subscriber', 'src/core/impact.ts', 'Subscriber', ROLE],
  ['subscriber', 'src/webview/components/ImpactPanel.tsx', 'Subscriber', ROLE],
  ['transmission', 'src/core/sheets/planInstalled.ts', 'Transmissions without frames', SHEET],
  ['transmission', 'src/core/sheets/planPhysical.ts', 'transmissions', SHEET],
  ['transmission', 'src/core/sheets/planPhysical.ts', 'sheet Transmissions', SHEET],
  ['device', 'src/core/routing.ts', 'but no device subscribes.', EVIDENCE],
  ['subscriber', 'src/core/routing.ts', 'but no device subscribes.', EVIDENCE],
  ['subscriber', 'src/core/routing.ts', 'where no subscriber can receive it.', EVIDENCE],
  ['draft bus', 'src/webview/components/guided/Guided.tsx', ', draft', DRAFT],
  ['draft bus', 'src/webview/components/guided/Guided.tsx', 'Draft', DRAFT],
  ['as a draft', 'src/webview/components/addMessage/ReviewStep.tsx', 'Included as a draft', 'The state of a generated header, which says DRAFT PREVIEW itself.'],
  ['device', 'src/webview/lib/replaceLru.ts', 'the device', KEY],
  ['device', 'src/extension/page.ts', 'width=device-width', 'HTML.'],
  ['device', 'src/core/codeTemplates.ts', '{{ e.device }}', 'A name in the templates of generated code.'],
  ['device', 'src/webview/screens/Code.tsx', 'name, icd_id, device, kind', 'Column names of a generated file.'],
  ['device', 'src/core/interfaces.ts', 'Define the missing capabilities in Devices.', 'Kept as it was: it is compared with recorded answers and accepted findings.'],
  ['subscriber', 'src/core/simulation/gaps.ts', 'The LRU subscribes to the message', 'A text of the simulation export, a file that other programs read.'],
  ['device', 'src/webview/lib/askedActions.ts', ' device', 'Names of actions that the side bar asks for, not shown.'],
  ['input', 'src/webview/components/descriptions/Needs.tsx', 'input, select, textarea', ELEMENT],
  ['input', 'src/webview/components/governed/Act.tsx', 'input, select, textarea', ELEMENT],
  ['input', 'src/webview/components/hardware/PartEditor.tsx', 'input, select', ELEMENT],
  ['input', 'src/webview/components/inspector/rows.ts', 'a, button, input', ELEMENT],
  ['input', 'src/webview/components/installLru/LrusStep.tsx', 'last-of-type input', ELEMENT],
  ['input', 'src/webview/components/installed/Receives.tsx', '"] input', ELEMENT],
  ['input', 'src/webview/components/instances/Revisions.tsx', 'input:not([readonly])', ELEMENT],
  ['input', 'src/webview/components/logical/MessageTools.tsx', 'form input', ELEMENT],
  ['input', 'src/webview/components/logical/SignalEditor.tsx', 'input, select', ELEMENT],
  ['input', 'src/webview/model/press.ts', 'button, a, input', ELEMENT],
  ['input', 'src/webview/lib/returnSpot.ts', 'input, select, button', ELEMENT],
  ['input', 'src/webview/screens/Descriptions.tsx', 'input, select, textarea', ELEMENT],
  ['input', 'src/webview/components/DiscreteEditor.tsx', 'Receiver input', ELECTRIC],
  ['input', 'src/webview/components/analog/AnalogPanels.tsx', 'At the input', ELECTRIC],
  ['input', 'src/core/analog.ts', /input/, ELECTRIC],
  ['input', 'src/core/analogChecks.ts', /input/, ELECTRIC],
  ['input', 'src/core/analogCode.ts', 'A/D input', ELECTRIC],
  ['input', 'src/core/analogEdit.ts', /^Input /, ELECTRIC],
  ['input', 'src/core/fieldWords.ts', /^(Input (impedance|filter)|Receiver input)$/, ELECTRIC],
  ['input', 'src/core/discreteLevels.ts', 'Input', ELECTRIC],
  ['input', 'src/webview/model/sample.ts', 'Input', ELECTRIC],
  ['input', 'src/core/protocols/help.ts', 'samples its inputs', ELECTRIC],
  ['input', 'src/core/rename.ts', 'analog inputs', ELECTRIC],
  ['input', 'src/webview/screens/Analog.tsx', 'A/D input', ELECTRIC],
  ['input', 'src/webview/components/addLru/AddLru.tsx', /[Rr]eads its inputs|inputs is not known/, SAMPLED],
  ['input', 'src/webview/components/addLru/WiringStep.tsx', /[Rr]eads its inputs|inputs is not known/, SAMPLED],
  ['input', 'src/webview/components/addSignal/RoutesPanel.tsx', /[Rr]eads its inputs|inputs is not known/, SAMPLED],
  ['input', 'src/webview/components/guided/LruSetup.tsx', /[Rr]eads its inputs|inputs is not known/, SAMPLED],
  ['input', 'src/webview/components/replaceLru/RecordsStep.tsx', /[Rr]eads its inputs|inputs is not known/, SAMPLED],
  ['input', 'src/webview/components/replaceLru/ReplacementStep.tsx', /[Rr]eads its inputs|inputs is not known/, SAMPLED],
  ['input', 'src/webview/components/replaceLru/ReviewStep.tsx', /[Rr]eads its inputs|inputs is not known/, SAMPLED],
  ['input', 'src/webview/lib/addBus.ts', 'inputs is not known', SAMPLED],
  ['input', 'src/webview/lib/addLru.ts', /[Rr]eads its inputs|inputs is not known/, SAMPLED],
  ['input', 'src/webview/components/addLru/ReviewStep.tsx', 'Timing inputs', CALCULATION],
  ['input', 'src/webview/components/addLru/WiringStep.tsx', 'Timing inputs', CALCULATION],
  ['input', 'src/webview/components/DelayTable.tsx', 'A missing input', CALCULATION],
  ['input', 'src/core/busBound.ts', 'Invalid input', CALCULATION],
  ['input', 'src/core/delayModel.ts', 'Invalid input', CALCULATION],
  ['input', 'src/core/inputFaults.ts', 'Invalid input', CALCULATION],
  ['input', 'src/core/latencyBudget.ts', 'Invalid input', CALCULATION],
  ['input', 'src/core/timingCandidate.ts', /(Invalid|Missing) input/, CALCULATION],
  ['input', 'src/webview/screens/Timing.tsx', 'Invalid input', CALCULATION],
  ['input', 'src/core/blocks/edit.ts', 'Inputs', 'The name of a struct of the generated C++, which no block can have.'],
  ['input', 'src/core/stored/validate.ts', 'input of ', CODE],
  ['input', 'src/core/codec/python.ts', 'help hex id input', CODE],
  ['input', 'src/core/between/plan.ts', 'input gone', CODE],
  ['input', 'src/core/instances/mend.ts', 'input gone', CODE],
  ['input', 'src/core/instances/settle.ts', 'input gone', CODE],
  ['input', 'src/core/instances/findings.ts', '/no input', CODE],
  ['input', 'src/core/simulation/gaps.ts', 'an input that reads nothing', 'A text of the simulation export, a file that other programs read.'],
  ['interface', 'src/webview/components/StartHere.tsx', 'An interface is built in four steps.', 'The interface control data of the aircraft, as in README.md. It is not a description of an LRU.'],
  ['interface', 'src/webview/components/connections/BusDetail.tsx', 'interface types', PORTS],
  ['interface', 'src/core/flows.ts', 'No interfaces of the two LRUs', PORTS],
  ['interface', 'src/webview/lib/hints.ts', 'interface cards', PORTS],
  ['interface', 'src/core/interfaces.ts', /interfaces?/i, PORTS],
  ['interface', 'src/core/fieldWords.ts', 'Interface', 'A column of a connector: the bus or link that a pin is part of.'],
  ['interface', 'src/core/sheets/planShared.ts', 'Interfaces', 'The name of the sheet Interfaces of the spreadsheet, which is the file format.'],
  ['interface', 'src/core/simulation/gaps.ts', 'The interface of the LRU', 'A text of the simulation export, a file that other programs read.'],
];

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? files(join(dir, x.name)) : /\.tsx?$/.test(x.name) ? [join(dir, x.name)] : []));

/** A text that a person could read: a sentence, a label, or what stands between tags. A lower-case word alone is a key. */
const read = (s: string) => /\s/.test(s.trim()) || /^[A-Z][a-z]+$/.test(s.trim());

type Node = { type?: string; value?: unknown; quasis?: { value: { cooked?: string | null; raw: string } }[]; [key: string]: unknown };

function textsOf(path: string): string[] {
  const parsed = parseSync(path, readFileSync(path, 'utf8'));
  expect(parsed.errors, path).toEqual([]);
  const found: string[] = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== 'object') return;
    const n = node as Node;
    if (n.type === 'ImportDeclaration' || n.type === 'TSLiteralType') return;
    if (n.type === 'Literal' && typeof n.value === 'string') { if (read(n.value)) found.push(n.value); }
    else if (n.type === 'TemplateLiteral') {
      const text = n.quasis!.map((x) => x.value.cooked ?? x.value.raw).join('…');
      if (read(text)) found.push(text);
    } else if (n.type === 'JSXText' && String(n.value).trim()) found.push(String(n.value).replace(/\s+/g, ' ').trim());
    // The word that is counted is a text, also where it is one word with a small letter.
    if (n.type === 'CallExpression' && (n.callee as { name?: string }).name === 'plural') found.push(...(n.arguments as Node[]).flatMap((a) => (typeof a.value === 'string' ? [a.value] : [])));
    Object.values(n).forEach(visit);
  };
  visit(parsed.program);
  return found;
}

it('uses one word for each thing', () => {
  const pack = JSON.parse(readFileSync('package.json', 'utf8')) as { contributes: unknown };
  const titles: string[] = [];
  JSON.stringify(pack.contributes, (k, v: unknown) => { if (typeof v === 'string' && /title|description|label|name|contents/i.test(k)) titles.push(v); return v; });
  const all: [string, string][] = [
    ...files('src').map((f) => f.replace(/\\/g, '/')).filter((f) => !FILES.some(([path]) => path.test(f))).flatMap((f) => textsOf(f).map((t): [string, string] => [f, t])),
    ...titles.map((t): [string, string] => ['package.json', t]),
  ];
  const used = new Set<number>();
  const wrong = all.flatMap(([file, text]) => GONE.filter(([word, found]) => found.test(text)).flatMap(([word, , instead]) => {
    const at = KEPT.findIndex(([of, path, part]) => of === word && (!path || path === file) && (typeof part === 'string' ? text.includes(part) : part.test(text)));
    if (at >= 0) { used.add(at); return []; }
    return [`${file}: "${text}" says ${word}; say ${instead}`];
  }));
  expect(wrong).toEqual([]);
  // An exception that nothing needs any more is taken out of the list.
  expect(KEPT.filter((_, i) => !used.has(i))).toEqual([]);
});
