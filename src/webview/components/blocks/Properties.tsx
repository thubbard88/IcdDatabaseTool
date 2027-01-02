import type { ReactNode } from 'react';
import { rateWord, variableOf } from '../../../core/blocks/binding';
import { childrenOf, portById, portsInOrder } from '../../../core/blocks/find';
import { typeOfPort } from '../../../core/blocks/types';
import { deviceOf } from '../../../core/lookup';
import { messageById, signalById } from '../../../core/routing';
import { messageText } from '../../../core/sources';
import { blockChain, type BlockItem } from '../../../core/targets';
import type { BlockPort, PortBinding, Project, SoftwareBlock } from '../../../core/model/types';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';
import { KeyValue, Panel } from '../ui';
import { BlockRequirements } from './requirements/BlockRequirements';
import { FindingList } from './FindingList';
import { saysOrder, type Mark } from './findings';
import { AGAINST, drawingOf, numbersIn } from './drawing';
import { direction, endName, FORM, itemName, KIND, lineFacts, LINE_KIND, lineType, notSetWords, rateWords, signalName, typeWords, valueWords } from './words';
import { BlockSource } from './source/BlockSource';

/** All values of what is selected, in words. Only its requirements can be changed here. */

type Rows = [string, ReactNode | undefined][];
/** KeyValue calls a missing value "Not set". A row that does not apply is left out instead. */
const only = (rows: ([string, ReactNode | undefined] | false | undefined)[]): Rows => rows.filter((r): r is [string, ReactNode | undefined] => !!r);

export const lruName = (p: Project, uid: string) => deviceOf(p, uid)?.id ?? 'an LRU that is gone';

interface Props {
  found: BlockItem;
  /** Selects on the open page. */
  pick: (id: string) => void;
  /** The findings about it. */
  marks?: readonly Mark[];
}

export function Properties({ found, pick, marks }: Props) {
  const { project } = useProject();
  const title = found.kind === 'line' ? `Line to ${endName(project, found.line.to)}` : itemName(project, found);
  return (
    <section aria-label="Properties of the selection">
      <Panel title={title}>
        {found.kind === 'block' && <Block block={found.block} pick={pick} marks={marks} />}
        {found.kind === 'port' && <Port block={found.block} port={found.port} />}
        {found.kind === 'line' && <Line found={found} marks={marks} />}
        {found.kind !== 'block' && found.kind !== 'line' && <FindingList marks={marks} />}
        {(found.kind === 'element' || found.kind === 'state' || found.kind === 'transition') && (
          <p>This {found.kind} is inside {KIND[found.block.kind]} {found.block.name}. What is inside is not shown yet.</p>
        )}
      </Panel>
    </section>
  );
}

function where(p: Project, block: SoftwareBlock): string {
  if (block.parent === undefined) return 'nothing: it is a root block';
  const way = blockChain(p, block.parent);
  if (!way.length) return 'a block that is gone';
  return `${way.map((b) => b.name).join(' › ')}${way.includes(block) ? '. So it is inside itself' : ''}`;
}

function Block({ block, pick, marks }: { block: SoftwareBlock; pick: (id: string) => void; marks?: readonly Mark[] }) {
  const { project } = useProject();
  const root = block.parent === undefined;
  const { source, logic, chart } = block;
  const against = !root && drawingOf(project, block.parent).boxes.some((b) => b.id === block.id && b.against);
  return (
    <>
      <KeyValue rows={only([
        ['Name', block.name],
        ['Kind', KIND[block.kind]],
        ['Description', block.description ?? 'none'],
        ['Inside', where(project, block)],
        root && ['Runs on', block.lrus?.map((uid) => lruName(project, uid)).join(', ') ?? 'no LRU'],
        ['Rate', rateWords(project, block)],
        !root && ['Start step', block.startStep ?? 'not set, so 1'],
        !root && ['Number, in the order in which they run', `${numbersIn(project, block.parent).get(block.id) ?? 'none'}${against && !saysOrder(marks, against) ? `. Warning: ${AGAINST}` : ''}`],
        !root && ['Order, as set', block.order ?? 'not set, so it follows the data'],
        block.kind === 'parent' && ['Blocks inside', childrenOf(project, block.id).length],
        block.kind === 'code' && ['Source form', source?.form ?? 'no source yet'],
        source && ['Source file', source.path ?? 'not set'],
        source && ['Source name', source.symbol ?? 'not set'],
        source && ['Bazel label', source.target ?? 'not set'],
        logic && ['Elements', logic.elements.length],
        chart && ['States', chart.states.length],
        chart && ['Transitions', chart.transitions.length],
      ])} />
      <FindingList marks={marks} />
      <BlockSource block={block} />
      <BlockRequirements key={block.id} block={block} />
      <h3>Ports</h3>
      {block.ports.length === 0 && <p className="secondary">No ports.</p>}
      <ul>
        {portsInOrder(block).map((port) => (
          <li key={port.id}>
            <button type="button" className="sig-link" onClick={() => pick(port.id)}>{port.name}</button>{' '}
            <span className="secondary">{direction(port)}, {port.call ? 'function call' : typeWords(project, typeOfPort(project, port))}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function binding(p: Project, block: SoftwareBlock, port: BlockPort, b: PortBinding): ReactNode {
  const discrete = p.discreteLinks.flatMap((l) => l.discretes.map((d) => ({ d, bus: l.bus }))).find((x) => x.d.id === b.discrete);
  const signal = b.signal === undefined ? undefined : signalById(p, b.signal);
  const message = b.message === undefined ? undefined : messageById(p, b.message);
  const what = b.discrete !== undefined
    ? <>discrete {discrete ? <Go to="buses" param={discrete.bus}>{discrete.d.name}</Go> : 'that is gone'}</>
    : b.signal !== undefined
      ? <>signal {signal ? <Go to="signals" param={signal.id}>{signal.name}</Go> : 'that is gone'}{b.message === undefined ? '' : ` in ${message ? messageText(p, message) : 'a message that is gone'}`}</>
      : 'nothing yet';
  const variables = b.signal === undefined ? [] : (b.lru === undefined ? block.lrus ?? [] : [b.lru]).flatMap((uid) => {
    const found = variableOf(p, port.id, uid, b.signal!, b.message);
    return found ? [found.differs ?? `Software variable in ${lruName(p, uid)}: ${found.variable}. The names agree.`] : [];
  });
  return <>{b.lru === undefined ? 'All LRUs of the block' : lruName(p, b.lru)}: {what}{variables.map((text) => <div key={text} className="secondary">{text}</div>)}</>;
}

function portRows(p: Project, block: SoftwareBlock, port: BlockPort): Rows {
  const type = typeOfPort(p, port);
  const out = port.direction === 'out';
  const { call } = port;
  return only([
    ['Port', port.name],
    ['Direction', direction(port)],
    port.description !== undefined && ['Description', port.description],
    ['Block', block.name],
    ['Place among the ports', port.place],
    !call && ['Type', typeWords(p, type)],
    call && ['Function call', out ? 'this port calls' : 'this port does the call'],
    call && ['Parameters', call.parameters.length
      ? [...call.parameters].sort((a, b) => a.place - b.place).map((x) => <div key={x.id}>{x.name}: {x.direction}, {typeWords(p, x.type)}</div>)
      : 'none'],
    call && ['Returns', call.returns ? typeWords(p, call.returns) : 'nothing'],
    port.from !== undefined && ['Line from', endName(p, port.from)],
    port.calls !== undefined && ['Calls', endName(p, port.calls)],
    !out && !call && ['May have no line', port.optional ? 'yes' : 'no'],
    !out && !call && ['Reads the value of the last step', port.delayed ? 'yes' : 'no'],
    !out && !call && ['Rate change', !port.rateChange ? 'no' : block.parent === undefined && port.icd?.length
      ? `yes, the newest value that arrived is read${rateWord(p, port.id) ? `: ${rateWord(p, port.id)}` : ''}`
      : 'yes, the line may join two rates here'],
    port.passesOn !== undefined && ['Passes on', portById(p, port.passesOn)?.name ?? 'a port that is gone'],
    // A port that passes a value on has no first value of its own.
    !call && (out ? port.passesOn === undefined || port.initial !== undefined : port.optional) && [out ? 'Value before the first step' : 'Value without a line',
      port.initial === undefined ? notSetWords(p, type) : valueWords(p, type, port.initial)],
    block.parent === undefined && ['In the ICD', port.icd?.length ? port.icd.map((b) => <div key={b.id}>{binding(p, block, port, b)}</div>) : 'not bound'],
  ]);
}

function Port({ block, port }: { block: SoftwareBlock; port: BlockPort }) {
  const { project } = useProject();
  return (
    <>
      <KeyValue rows={portRows(project, block, port)} />
      {block.kind === 'parent' && <p><Go to="blocks" target={{ block: block.id }}>Open {block.name}</Go></p>}
    </>
  );
}

function Line({ found, marks }: { found: Extract<BlockItem, { kind: 'line' }>; marks?: readonly Mark[] }) {
  const { project } = useProject();
  const { line, port, block } = found;
  const facts = lineFacts(project, line);
  return (
    <>
      <KeyValue rows={[
        ['Signal name', signalName(project, line)],
        ['From', endName(project, line.from)],
        ['To', endName(project, line.to)],
        ['Type', lineType(project, line)],
        ['Kind of line', LINE_KIND[facts.kind]],
        ['Drawn as', FORM[facts.kind]],
        ['Marks', facts.marks.length ? facts.marks.map((m) => <div key={m.text}>{m.text}</div>) : 'none'],
        ['The two ends', facts.wrong?.text ?? 'agree'],
      ]} />
      <FindingList marks={marks} said={facts.wrong?.text} />
      {port && (
        <>
          <h3>{line.call ? 'The port that calls' : 'The port that it feeds'}</h3>
          <KeyValue rows={portRows(project, block, port)} />
        </>
      )}
    </>
  );
}
