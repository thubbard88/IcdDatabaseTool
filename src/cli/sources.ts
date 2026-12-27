import { deviceOf, messageById, signalById } from '../core/lookup';
import { plural } from '../core/routing';
import { sourceLoss, type Loss, type LossResult, type NeedResult, type SourceState, type Standing } from '../core/sourceLoss';
import { AS_MODELLED, leftText, lossText, needText, nominalText, problemText, STATE_WORDS, unknownText } from '../core/sourceWords';
import { busRef, deviceRef, type Version } from './project';
import { section, type Classes, type Result } from './result';

/** `sources`: what core/sourceLoss.ts says of the needs of the project. Nothing is worked out here. */

export const SOURCES_CLASSES: Classes = { error: 'failing', unassessed: 'unassessed' };

const ORDER: [SourceState, string][] = [['not met', 'Not met'], ['unknown', 'Unknown'], ['met', 'Met']];

export function sources({ p }: Version): Result {
  const needs = p.sourceNeeds ?? [];
  const results = sourceLoss(p, needs);
  const lrus = (names: string[]) => names.map((x) => deviceRef(p, x));
  const standing = (x: Standing) => ({ state: x.state, sure: x.sure, possible: x.possible, surviving: lrus(x.surviving), doubtful: lrus(x.doubtful) });
  const lossRef = (l: Loss) => (l.kind === 'connection'
    ? { kind: l.kind, lru: deviceRef(p, l.device), port: { id: l.port, name: l.name }, bus: busRef(p, l.bus) }
    : { kind: l.kind, ...(l.kind === 'lru' ? deviceRef : busRef)(p, l.id) });
  const judged = (x: LossResult) => ({ loss: lossRef(x.loss), ...standing(x), lost: lrus(x.lost) });
  // A need holds permanent IDs. What is not in the project any more has no name.
  const signalName = (id: string) => signalById(p, id)?.name ?? id;
  const lruName = (ref: string) => deviceOf(p, ref)?.id ?? ref;

  const data = results.map((r, i) => {
    const n = needs[i];
    return {
      id: n.id, signal: { id: n.signalId, name: signalById(p, n.signalId)?.name ?? null }, receiver: { id: n.receiver, name: deviceOf(p, n.receiver)?.id ?? null },
      asked: { nominal: n.nominal, minimum: n.minimum, separateBuses: !!n.separateBuses, losses: n.losses ?? null, own: (n.own ?? []).map((x) => ({ id: x.device, name: lruName(x.device), reason: x.reason })) },
      state: r.state, problems: r.problems.map((kind) => ({ kind, text: problemText(n, kind) })),
      nominal: standing(r.nominal), undelivered: lrus(r.undelivered), losses: r.losses.map(judged), shared: r.shared.map(judged),
      unknown: r.unknown.map((u) => ({
        kind: u.kind, source: deviceRef(p, u.source), text: unknownText(p, signalName(n.signalId), u),
        ...(u.kind === 'forwards' ? { from: lrus(u.from) } : u.kind === 'frame' ? { realizations: u.realizations } : { messages: u.messages.map((id) => ({ id, name: messageById(p, id)?.name ?? id })) }),
      })),
    };
  });

  const left = (x: Standing & { lost: string[] }) => [
    ...(x.lost.length ? [`Lost: ${x.lost.join(', ')}.`] : []), ...(x.surviving.length ? [`Left: ${x.surviving.join(', ')}.`] : []), ...(x.doubtful.length ? [`Not sure: ${x.doubtful.join(', ')}.`] : []),
  ].join(' ');
  const say = (r: NeedResult, i: number) => [
    `${signalName(needs[i].signalId)} at ${lruName(needs[i].receiver)}: ${STATE_WORDS[r.state]}`,
    ...[
      needText(needs[i]),
      ...(needs[i].own ?? []).map((x) => `${lruName(x.device)} makes the value itself, as a person states: ${x.reason}`),
      ...(r.problems.length ? r.problems.map((x) => problemText(needs[i], x)) : [
        `${nominalText(r)} ${STATE_WORDS[r.nominal.state]}.`,
        ...(r.undelivered.length ? [`Nothing brings it from ${r.undelivered.join(', ')}.`] : []),
        ...r.losses.map((x) => `${leftText(r, x)}: ${STATE_WORDS[x.state]}. ${left(x)}`.trimEnd()),
        ...r.shared.map((x) => `Shared: ${lossText(x.loss)} hits ${[...x.lost, ...x.doubtful.filter((s) => !r.nominal.doubtful.includes(s))].join(', ')}.`),
        ...r.unknown.map((u) => unknownText(p, signalName(needs[i].signalId), u)),
      ]),
    ].map((l) => `  ${l}`),
  ];

  const of = (state: SourceState) => results.filter((r) => r.state === state).length;
  const summary = { needs: results.length, met: of('met'), notMet: of('not met'), unknown: of('unknown') };
  return {
    data: { needs: data, summary, note: AS_MODELLED },
    text: results.length
      ? [
        ...ORDER.flatMap(([state, title]) => section(title, results.flatMap((r, i) => (r.state === state ? say(r, i) : [])))),
        '', `${plural(summary.needs, 'need')}: ${summary.met} met, ${summary.notMet} not met, ${summary.unknown} unknown.`, AS_MODELLED,
      ]
      : ['', 'This project has no needs for independent sources.'],
    counts: { error: summary.notMet, unassessed: summary.unknown },
  };
}
