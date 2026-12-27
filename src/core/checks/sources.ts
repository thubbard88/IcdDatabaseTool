import { deviceById, deviceOf, signalById } from '../lookup';
import type { Project, SourceNeed } from '../model/types';
import { busByName, list } from '../routing';
import type { Loss, LossResult, NeedResult } from '../sourceLoss';
import { AS_MODELLED, lossName, problemText, unknownText } from '../sourceWords';
import { finding, rule } from './rule';
import type { Finding, FindingTarget, Unassessed } from './types';

/** Whether each LRU that needs a number of independent sources has them, also after one loss (issue #406, docs/design/source-loss.md). */

export { AS_MODELLED };
const FEW = 3;

/** By permanent IDs, so that a new name changes nothing. */
function lossId(p: Project, l: Loss): string {
  const uid = (name: string) => deviceById(p, name)?.uid ?? name;
  if (l.kind === 'connection') return `connection ${uid(l.device)}/${l.port}`;
  return l.kind === 'lru' ? `lru ${uid(l.id)}` : `bus ${busByName(p, l.id)?.id ?? l.id}`;
}
const some = (all: string[]) => (all.length > FEW + 1 ? `${all.slice(0, FEW).join(', ')} or ${all.length - FEW} more` : all.length > 1 ? `${all.slice(0, -1).join(', ')} or ${all.at(-1)}` : all[0]);

const signalTarget = (p: Project, n: SourceNeed): FindingTarget => { const s = signalById(p, n.signalId); return s ? { label: s.name, action: 'Open', screen: 'signals', param: s.id } : { label: 'Signals', action: 'Open', screen: 'signals' }; };
const lru = (id: string): FindingTarget => ({ label: id, action: 'Open', screen: 'devices', param: id });
/** Each LRU and each bus once. */
const once = (all: FindingTarget[]) => [...new Map(all.map((t) => [`${t.screen}/${t.param ?? ''}`, t])).values()];
const toLoss = (l: Loss): FindingTarget[] => {
  const bus = (id: string): FindingTarget => ({ label: id, action: 'Open', screen: 'buses', param: id });
  if (l.kind === 'connection') return [lru(l.device), bus(l.bus)];
  return [l.kind === 'lru' ? lru(l.id) : bus(l.id)];
};

function notMet(p: Project, x: NeedResult, n: SourceNeed, receiver: string): Finding {
  const s = signalById(p, n.signalId)!;
  const { nominal } = x;
  const all = nominal.surviving.length + nominal.doubtful.length;
  const failed = x.losses.filter((l) => l.state === 'not met');
  const text: string[] = [];
  if (s.retiredBy) text.push(`${s.name} (${s.id}) is retired. Enter the need for ${s.retiredBy}.`);
  if (nominal.state === 'not met') {
    const apart = n.separateBuses && all >= n.nominal;
    text.push(`${receiver} needs ${n.nominal} independent ${n.nominal === 1 ? 'source' : 'sources'}${n.separateBuses ? ', each by a bus of its own' : ''}. With nothing lost it has ${apart ? `${nominal.possible} by a bus of ${nominal.possible === 1 ? 'its' : 'their'} own` : all}, as modelled.`);
    if (x.undelivered.length) text.push(`Nothing brings it from ${list(x.undelivered)}.`);
  }
  if (failed.length) {
    const left = (l: LossResult) => l.surviving.length + l.doubtful.length;
    const least = Math.min(...failed.map(left));
    const worst = failed.filter((l) => left(l) === least);
    const others = failed.length - worst.length;
    text.push(`${least} of ${all} ${all === 1 ? 'source' : 'sources'} left after the loss of ${some(worst.map((l) => lossName(l.loss)))}, as modelled. ${receiver} needs ${n.minimum}.${others ? ` Too few are left after ${others} other ${others === 1 ? 'loss' : 'losses'} too.` : ''}`);
  }
  return finding('sources', n.id, {
    item: `${s.name} at ${receiver}`, level: 'Error', where: 'signals', devices: [receiver], text: [...text, AS_MODELLED].join(' '),
    evidence: [
      `${n.nominal}/${n.minimum}${n.separateBuses ? '/separate' : ''}`, `nominal ${nominal.sure}-${nominal.possible}`,
      ...failed.map((l) => `${lossId(p, l.loss)}: ${l.possible}`).sort(),
    ].join(' | '),
    targets: once([signalTarget(p, n), lru(receiver), ...x.undelivered.map(lru), ...failed.flatMap((l) => toLoss(l.loss))]),
  });
}

function notKnown(p: Project, x: NeedResult, n: SourceNeed, receiver: string): Unassessed {
  const s = signalById(p, n.signalId)!;
  return {
    item: `${s.name} at ${receiver}`, about: n.id, where: 'signals', param: s.id,
    text: `It is not known whether ${receiver} has the sources that it needs. ${[...new Set(x.unknown.map((u) => unknownText(p, s.name, u)))].join(' ')} ${AS_MODELLED}`,
    gap: 'sources that may not be independent',
  };
}

export const sources = rule({
  id: 'sources', says: 'Every LRU has the independent sources that it needs, as modelled', needs: ['sources'],
  applies: ({ p }) => !!p.sourceNeeds?.length,
  check: ({ p, sources: results }) => {
    const findings = new Map<string, Finding>();
    const unassessed: Unassessed[] = [];
    const add = (f: Finding) => { if (!findings.has(f.id)) findings.set(f.id, f); };
    p.sourceNeeds!.forEach((n, i) => {
      const x = results[i];
      const receiver = deviceOf(p, n.receiver)?.id;
      const item = `${signalById(p, n.signalId)?.name ?? n.signalId} at ${receiver ?? n.receiver}`;
      const bad = (about: string, text: string) => add(finding('sources', about, {
        item, level: 'Error', where: 'signals', devices: receiver ? [receiver] : [], text, targets: once([signalTarget(p, n), ...(receiver ? [lru(receiver)] : [])]),
      }));
      const gone = (n.own ?? []).filter((o) => !deviceOf(p, o.device)).map((o) => o.device);
      if (gone.length) bad(`${n.id}/own`, `The need says that ${list(gone)} makes the value itself, and no such LRU exists.`);
      if (x.problems.length || receiver === undefined) bad(n.id, `The need for independent sources cannot be judged. ${x.problems.map((k) => problemText(n, k)).join(' ')}`);
      else if (x.state === 'not met') add(notMet(p, x, n, receiver));
      else if (x.state === 'unknown') unassessed.push(notKnown(p, x, n, receiver));
    });
    return { findings: [...findings.values()], unassessed, holds: !findings.size && !unassessed.length };
  },
});
