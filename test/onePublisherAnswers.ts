import { byHand } from './present';
import { addAnalogLink, addChannel, removeChannel } from '../src/webview/lib/analogEdit';
import { reviewOf } from '../src/webview/lib/addSignalReview';
import { busLoad } from '../src/webview/lib/busLoad';
import { compareDesigns } from '../src/webview/lib/changes';
import { generateHeader, headerBanner } from '../src/webview/lib/codegen';
import { defaultTemplate } from '../src/webview/lib/codeTemplates';
import { impactOf } from '../src/webview/lib/impact';
import { renderTemplate } from '../src/webview/lib/jinja';
import { projectRequirements, requirementsCsv } from '../src/webview/lib/requirements';
import { reportCsv } from '../src/webview/lib/report/reportCsv';
import { buildReport } from '../src/webview/lib/report/reportModel';
import { reportPdf } from '../src/webview/lib/report/reportPdf';
import { signalTrace } from '../src/webview/lib/signalCatalogue';
import { fillMappings } from '../src/webview/lib/suggestMappings';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { complete, hardware } from './addSignalFixture';
import { readPdf } from './pdfReader';
import { inputFor } from './reportFixture';

/**
 * What the program says about the bundled sample, where every message has exactly one publisher.
 * onePublisherAnswers.json was recorded with this function from the version before #93, which named
 * only the first of several publishers. Naming all of them must leave these answers as they were.
 * The two paragraphs of the PDF that state how reconstruction is worked were replaced with #180, and the one on what a proven bound rests on was added.
 */

const lines = (text: string) => text.split('\n');

const header = (p: Project, bus: string) => { const h = generateHeader(p, bus, 'cpp', 'raw'); return headerBanner(h) + renderTemplate(defaultTemplate('cpp').text, { ...h.context }); };

function report(p: Project) {
  const built = buildReport(inputFor(p, { breakdown: 'every' }));
  if ('problem' in built) throw new Error(built.problem);
  // The report names the version that made it, which is another one with every release.
  const anyVersion = (text: string) => text.replace(/(ICD Workbench) \d+\.\d+\.\d+/g, '$1 x.y.z');
  return { csv: lines(reportCsv(built.report)).map(anyVersion), pdf: readPdf(reportPdf(built.report)).texts.map((t) => anyVersion(t.text)) };
}

/** The frame gets an ID on the bus that is chosen, as no LRU receives a message without one since #307. */
const defined = (d: ReturnType<typeof complete>) => ({ ...d, assignments: { ...d.assignments, 'CAN-A': { ...d.assignments['CAN-A'], address: '0x190' } } });
function addedSignal() {
  const p = hardware();
  const { candidate, check, unmapped, delays } = reviewOf(p, defined(complete(p)));
  const { blocking } = reviewOf(p, complete(p));
  return { roles: candidate.roles, routes: check.routes.map((r) => [r.receiver, r.result, r.chosen, r.reasons]), blocking, unmapped, delays: delays.map((d) => [d.receiver, d.bus, d.result?.worstMs]) };
}

function analogEdits(p: Project) {
  const link = addAnalogLink(p, { name: 'ANA-NEW', messageId: 'ICD-MSG-0143', quantity: 'voltage', wiring: 'differential', source: 'converter', receivers: [{ device: 'FCC-A', kind: 'converter' }] });
  const made = link.realizations.find((r) => r.bus === 'ANA-NEW')!;
  const less = removeChannel(link, made.channels![0].id);
  const bare = { ...byHand(link), realizations: link.realizations.map((r) => (r === made ? { ...r, channels: [] } : r)) };
  return [link, addChannel(less, made.id, made.channels![0].signalId), addChannel(bare, made.id, made.channels![0].signalId)].map((q) => [q.realizations.find((r) => r.id === made.id), q.devices.map((d) => [d.id, d.ports])]);
}

export function onePublisherAnswers(): unknown {
  const p = sampleProject();
  const faster = { ...p, signals: p.signals.map((s) => (s.id === 'ICD-SIG-0611' ? { ...s, rateHz: 25 } : s)) };
  return JSON.parse(JSON.stringify({
    requirements: lines(requirementsCsv(p, projectRequirements(p))),
    implementations: p.signals.map((s) => [s.id, signalTrace(p, s.id)!.implementations.map((i) => [i.realization.id, i.publishers, i.receivers])]),
    loads: p.buses.map((b) => { const { rows, ...load } = busLoad(p, b); return [b.name, load, rows.map((r) => [r.message.id, r.publisher, r.pct])]; }),
    mappings: fillMappings(p).mappings,
    report: report(p),
    impact: impactOf(p, compareDesigns(p, faster), p, faster).rows,
    headers: p.buses.map((b) => [b.name, lines(header(p, b.name))]),
    addedSignal: addedSignal(),
    analogEdits: analogEdits(p),
  }));
}
