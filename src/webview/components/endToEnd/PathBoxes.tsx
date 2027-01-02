import { busOf, frameText, isAnalog, onBus, onLru, onSampling, portOf, txPorts, type Choice, type Link } from '../../../core/endToEndPath';
import type { SignalPath } from '../../../core/bindings/paths';
import { placeOf } from '../../../core/frames';
import { position } from '../../../core/layout';
import { softwareEnd } from '../../../core/endToEndBlocks';
import { addressOf } from '../../../core/targets';
import { plain } from '../../../core/delayModel';
import { methodLabel } from '../../../core/sampling';
import { mappingFor } from '../../../core/sources';
import type { Project } from '../../../core/model/types';
import { Mend } from './Mend';

interface Box { title: string; who: string; code?: string; lines: string[]; link?: Link }

/** The name that the flight software has for the value on this path, and on no other. */
function variable(p: Project, c: Choice, lru: string, path: SignalPath | undefined) {
  // Without its path a lost one has no name here: asked for by the message, it would get that of the path that works.
  if (c.lost && !path) return undefined;
  return (path ? mappingFor(p, path) : mappingFor(p, lru, c.signal.id, c.message.id))?.variable || undefined;
}

function variableBox(p: Project, c: Choice, title: string, lru: string | undefined, path: SignalPath | undefined): Box {
  if (!lru) return { title, who: title.startsWith('Sender') ? 'No sender' : 'No receiver', lines: [] };
  const name = variable(p, c, lru, path);
  return { title, who: lru, code: name, lines: [...(name ? [] : ['No variable is bound']), [c.signal.type, c.signal.unit].filter(Boolean).join(' · ')], link: onLru(p, lru) };
}

/** The step inside the software at one end. None where the LRU has no software blocks. */
function blocksBox(p: Project, c: Choice, role: 'sender' | 'receiver', lru: string | undefined): Box[] {
  const end = lru === undefined ? undefined : softwareEnd(p, lru, role, c.signal.id, c.message.id);
  if (!end) return [];
  const title = role === 'sender' ? 'Block that makes it' : 'Blocks that read it';
  const link: Link = { screen: 'blocks', ...addressOf(p, 'blocks', end.at), text: 'Open in Blocks' };
  if (!end.ports.length) return [{ title, who: 'No port is bound', lines: [`No block of ${lru} has a port for it`], link }];
  const none = role === 'sender' ? 'No block makes it' : 'No block reads it';
  const delay = end.unassessed || end.delayMs === 'unassessed' ? ['Delay inside the software: unassessed', ...(role === 'receiver' ? ['Not in the delay figures below'] : [])]
    : role === 'sender' ? ['Its time is part of the specified delay of the signal']
      : end.delayMs === undefined ? [] : [`Delay inside the software: at most ${plain(end.delayMs)} ms`, 'Not in the delay figures below'];
  return [{
    title, who: end.blocks.map((b) => b.path).join(', ') || none,
    lines: [`${end.ports.length === 1 ? 'Port' : 'Ports'} ${end.ports.join(', ')}`, ...end.blocks.map((b) => `${b.path}: ${b.rateHz === undefined ? 'rate not set' : `${plain(b.rateHz)} Hz`}`), ...delay],
    link,
  }];
}

function boxes(p: Project, c: Choice): Box[] {
  const { route, tx, rx, sender, receiver, signal } = c;
  const bus = p.buses.find((b) => b.name === busOf(c));
  const frame = route?.frame ?? c.lost?.carrier.frame ?? p.realizations.find((r) => r.id === tx?.transmission)?.frames.find((f) => f.id === tx?.frameId);
  const place = frame?.layout ? placeOf(frame.layout, signal.id) : undefined;
  const where = [frameText(p, c), place && frame?.layout ? position(frame.layout, place.field) : ''].filter(Boolean).join(', ');
  const sampling = route?.result && !isAnalog(route.result) ? route.result.sampling : undefined;
  return [
    ...blocksBox(p, c, 'sender', sender),
    variableBox(p, c, 'Sender variable', sender, tx),
    {
      title: 'TX port and field', who: [sender ?? 'No sender', txPorts(p, c)].filter(Boolean).join(' · '),
      lines: [where || 'No frame carries it', ...(frame?.rateHz ? [`${frame.rateHz} Hz`] : [])], link: sender ? onLru(p, sender) : undefined,
    },
    { title: 'Bus', who: bus?.name ?? 'No bus', lines: bus ? [bus.protocol] : ['No bus carries it'], link: onBus(c) },
    {
      title: 'RX port', who: [receiver ?? 'No receiver', portOf(c)].filter(Boolean).join(' · '),
      lines: sampling ? [sampling.rateHz ? `Read at ${sampling.rateHz} Hz` : 'Sample rate not set', methodLabel(sampling.choice)] : c.lost ? ['Not delivered on this path'] : receiver ? ['How it reads is not worked out for this path'] : [],
      link: receiver ? onSampling(p, receiver) : undefined,
    },
    variableBox(p, c, 'Receiver variable', receiver, rx),
    ...blocksBox(p, c, 'receiver', receiver),
  ];
}

export function PathBoxes({ project, choice }: { project: Project; choice: Choice }) {
  return (
    <ol className="e2e-path">
      {boxes(project, choice).map((b) => (
        <li key={b.title}>
          <h3>{b.title}</h3>
          <strong>{b.who}</strong>
          {b.code && <code>{b.code}</code>}
          {b.lines.map((line) => <span key={line}>{line}</span>)}
          {b.link && <Mend link={b.link} about={b.title} />}
        </li>
      ))}
    </ol>
  );
}
