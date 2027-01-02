import { useMemo, useState } from 'react';
import { confirmNumbers, elementsOf, fedType, joinLogic, otherUnit, portCount, removeLogicLine, setElement, shapeOf, storedText, storedType, type Change } from '../../../core/blocks/logic/edit';
import type { Result } from '../../../core/blocks/edit';
import { definitionOf } from '../../../core/blocks/logic/elements';
import { logicOf } from '../../../core/blocks/logic/record';
import type { LogicFault } from '../../../core/blocks/logic/rules';
import { BASIC_TYPES, type DataType, type LogicElement, type Project, type SoftwareBlock } from '../../../core/model/types';
import { useProject } from '../../model/store';
import { Editing } from '../readOnly/Editing';
import { typeWords, valueWords } from '../blocks/words';
import { Choice, Text } from './Field';
import { ElementHelp } from './Help';
import { faceWith } from './drawing';
import { elementName, portWords, shapeWords } from './words';

/** The values of one element. Every control comes from its definition, by the name of the field that the option is. */

/** Does an edit and answers why it was refused, or nothing when it was done. */
export type Act = (said: string, edit: (p: Project) => Result) => string | undefined;

/** "50" or "1, 2, 3", and the values of an enumeration by name. */
function numbersText(p: Project, type: DataType | undefined, value: readonly string[] | string | undefined): string {
  if (value === undefined) return '';
  return [value].flat().map((v) => (/^ICD-BTY-/.test(v) ? valueWords(p, type && { base: type.base }, v).replace(/^.*::/, '') : v)).join(', ');
}

export function typeChoices(p: Project, now: string | undefined): [string, string][] {
  const all: [string, string][] = [...BASIC_TYPES.map((x): [string, string] => [x, x]), ...(p.blockTypes ?? []).filter((t) => t.values).map((t): [string, string] => [t.id, t.name])];
  return [...(now ? [] : [['', 'not set'] as [string, string]]), ...all, ...(now && !all.some(([v]) => v === now) ? [[now, typeWords(p, { base: now })] as [string, string]] : [])];
}

/** The type that a person sets. A number that is in the element keeps its digits, so a new unit for it is asked about. */
function TypeFields({ label, type, numbers, onDo }: { label: string; type: DataType | undefined; /** The numbers written for this type, in words. */ numbers: string; onDo: (next: DataType) => string | undefined }) {
  const { project } = useProject();
  const [asked, setAsked] = useState<DataType>();
  const take = (next: DataType): string | undefined => {
    if (numbers && (type?.unit ?? '') !== (next.unit ?? '')) { setAsked(next); return undefined; }
    return onDo(next);
  };
  const part = (change: Partial<DataType>): DataType => {
    const next = { ...(type ?? { base: 'double' }), ...change };
    if (next.length === undefined) delete next.length;
    if (!next.unit) delete next.unit;
    return next;
  };
  return (
    <fieldset className="bk-add">
      <legend>{label}</legend>
      <Choice label="Data type" value={type?.base ?? ''} options={typeChoices(project, type?.base)} onDo={(base) => take(part({ base }))} />
      <Text label="Length of the array" value={String(type?.length ?? '')} onDo={(text) => take(part({ length: text.trim() ? Number(text) : undefined }))} />
      <Text label="Unit" value={type?.unit ?? ''} onDo={(unit) => take(part({ unit: unit.trim() }))} />
      {asked && (
        <div className="callout warn" role="alertdialog" aria-label="The number has another unit">
          <p>{numbers} was written {type?.unit ? `in ${type.unit}` : 'without a unit'}. Is it right {asked.unit ? `in ${asked.unit}` : 'without a unit'}? It is not converted.</p>
          <div className="row">
            <button type="button" className="btn" onClick={() => { setAsked(undefined); onDo(asked); }}>Yes, {numbers} {asked.unit ?? 'without a unit'}</button>
            <button type="button" className="btn" onClick={() => setAsked(undefined)}>Keep the unit</button>
          </div>
        </div>
      )}
    </fieldset>
  );
}

function TimeFields({ label, time, onDo }: { label: string; time: LogicElement['time']; onDo: (time: LogicElement['time']) => string | undefined }) {
  const [asked, setAsked] = useState<'ms' | 's'>();
  const value = time?.value, unit = time?.unit ?? 's';
  return (
    <>
      <div className="lg-fields">
        <Text label={label} means={unit} value={String(value ?? '')} onDo={(text) => onDo({ value: text.trim() ? Number(text) : NaN, unit })} />
        <Choice label="Unit of the time" value={unit} options={[['s', 's'], ['ms', 'ms']]} onDo={(next) => {
          if (value !== undefined && next !== unit) { setAsked(next as 'ms' | 's'); return undefined; }
          return onDo({ value: value ?? 1, unit: next as 'ms' | 's' });
        }} />
      </div>
      {asked && asked !== unit && (
        <div className="callout warn" role="alertdialog" aria-label="The time has another unit">
          <p>{value} was written in {unit}. What is meant in {asked}?</p>
          <div className="row">
            <button type="button" className="btn" onClick={() => { setAsked(undefined); onDo({ value: Number((asked === 'ms' ? value! * 1000 : value! / 1000).toPrecision(12)), unit: asked }); }}>The same time, {Number((asked === 'ms' ? value! * 1000 : value! / 1000).toPrecision(12))} {asked}</button>
            <button type="button" className="btn" onClick={() => { setAsked(undefined); onDo({ value: value!, unit: asked }); }}>{value} {asked}</button>
            <button type="button" className="btn" onClick={() => setAsked(undefined)}>Keep {unit}</button>
          </div>
        </div>
      )}
    </>
  );
}

export function ElementForm({ block, element, names, faults, dt, act, ask, onRemove }: {
  block: SoftwareBlock;
  element: LogicElement;
  names: ReadonlyMap<string, string>;
  faults: readonly LogicFault[];
  dt: number | undefined;
  act: Act;
  /** As `act`, but where lines would go with it, it asks first. */
  ask: Act;
  onRemove: (id: string) => void;
}) {
  const { project } = useProject();
  const definition = definitionOf(element);
  const called = names.get(element.id)!;
  const logic = logicOf(project, block.id);
  const ports = Math.min(portCount(element) ?? 0, 256);
  const fed = fedType(project, block.id, element.id);
  const differs = otherUnit(project, block.id, element.id);
  const set = (what: string, change: Change) => ask(`${what} of ${called}`, (p) => setElement(p, block.id, element.id, change));
  const sources: [string, string][] = [
    ...block.ports.filter((x) => x.direction === 'in' && !x.call).map((x): [string, string] => [x.id, names.get(x.id)!]),
    ...elementsOf(block).map((e): [string, string] => [e.id, names.get(e.id)!]),
  ];
  const written = [element.value, element.tolerance, element.start].flatMap((v) => (v === undefined ? [] : [numbersText(project, element.type, v)])).join(' and ');
  /** An element that states its type itself, and one that no line says it to, has it set here. */
  const states = !!definition?.memory?.delayed || ports === 0 || (!fed && (element.value !== undefined || element.tolerance !== undefined));

  const own = useMemo(() => {
    const seen = logic.elements.find((e) => e.id === element.id);
    const types = Array.from({ length: ports }, (_, i) => {
      const line = logic.lines.find((l) => 'element' in l.to && l.to.element === element.id && l.to.at === i + 1);
      return line && shapeOf(logic, line.from);
    });
    return seen && types.every((t) => t) && !faults.some((f) => f.about.includes(element.id)) ? { element: seen, types: types.map((t) => t!), dt } : undefined;
  }, [logic, element.id, ports, faults, dt]);

  const control = ([option, { label, choices }]: [string, { label: string; choices?: readonly string[] }]) => {
    const value = (element as unknown as Record<string, unknown>)[option];
    if (choices) {
      const first = choices[0];
      return <Choice key={option} label={label} value={String(value ?? first)} options={choices.map((c) => [c, c] as const)} onDo={(next) => set(`Set "${label}"`, { [option]: next })} />;
    }
    if (option === 'time') return <TimeFields key={option} label={label} time={element.time} onDo={(time) => set('Set the time', { time })} />;
    if (option === 'type') {
      return states
        ? <TypeFields key={option} label={label} type={element.type} numbers={written} onDo={(type) => set('Set the type', { type })} />
        : element.type && written ? <p key={option} className="secondary">{written} is written {element.type.unit ? `in ${element.type.unit}` : 'without a unit'}, as {typeWords(project, element.type)}.</p> : null;
    }
    if (option === 'inputs') return <Text key={option} label={label} value={String(value ?? '1')} onDo={(text) => set('Changed the number of ports', { inputs: Number(text.trim() || NaN) })} />;
    // A number or more that a person writes.
    const list = option === 'value';
    // What is typed now is taken in the type and unit that arrive, also where the number before was written for another unit.
    const type = fed ? storedType(fed) : element.type;
    return (
      <Text
        key={option} label={`${label}${type?.unit ? `, in ${type.unit}` : ''}`} means={type && typeWords(project, type)} value={numbersText(project, element.type, value as string | string[] | undefined)}
        onDo={(text) => {
          const parts = text.split(',').map((x) => storedText(project, type, x.trim()));
          return set(`Set "${label}"`, { [option]: !text.trim() ? undefined : list ? parts : parts.join(',') });
        }}
      />
    );
  };

  return (
    <div className="bk-edit">
      <p className="secondary">{elementName(element)}. Shows <strong>{faceWith(project, block.id, element.id)}</strong>.</p>
      {faults.filter((f) => f.about.includes(element.id)).map((f, i) => <p key={i} className="callout warn"><strong>! Error.</strong> {f.text}</p>)}
      {differs && (
        <div className="callout warn" role="group" aria-label="The number was written for another unit">
          <p>{written} was written {differs.written.unit ? `in ${differs.written.unit}` : 'without a unit'} as {differs.written.base}, and {differs.from} is {typeWords(project, differs.arrives)}. Nothing is converted. Write the number again, or say that it is right.</p>
          <Editing><button type="button" className="btn" onClick={() => act(`Confirmed ${written} of ${called}`, (p) => confirmNumbers(p, block.id, element.id))}>{written} is right {differs.arrives.unit ? `in ${differs.arrives.unit}` : 'without a unit'}</button></Editing>
        </div>
      )}
      <Editing>
        <div className="bk-edit">
          <Text label="Name (optional)" name="element-name" value={element.name ?? ''} onDo={(name) => set('Changed the name', { name: name.trim() })} />
          <Text label="Description" name="element-description" value={element.description ?? ''} onDo={(description) => set('Changed the description', { description: description.trim() })} />
          {definition && Object.entries(definition.controls).map((entry) => control(entry as [string, { label: string; choices?: readonly string[] }]))}
          {Array.from({ length: ports }, (_, i) => {
            const at = i + 1;
            const from = element.from?.[at] ?? '';
            const line = logic.lines.find((l) => l.id === `${element.id}.${at}`);
            return (
              <Choice
                key={at} name={`source-${at}`} label={`${portWords(element, at).replace(/^p/, 'P')} comes from`} value={from}
                options={[['', 'nothing'], ...sources.filter(([id]) => id !== element.id || definition?.memory?.delayed || from === id), ...(from && !sources.some(([id]) => id === from) ? [[from, 'something that is gone'] as [string, string]] : [])]}
                onDo={(source) => act(source ? `Joined ${names.get(source)} to ${portWords(element, at)} of ${called}` : `Removed the line to ${portWords(element, at)} of ${called}`,
                  (p) => (source ? joinLogic(p, block.id, source, { element: element.id, at }) : line ? removeLogicLine(p, block.id, line.id) : { project: p }))}
              />
            );
          })}
        </div>
      </Editing>
      <p className="secondary">Gives: {shapeWords(project, shapeOf(logic, { element: element.id }))}. Goes to: {[
        ...elementsOf(block).flatMap((e) => Object.entries(e.from ?? {}).filter(([, from]) => from === element.id).map(([at]) => `${portWords(e, Number(at))} of ${names.get(e.id)}`)),
        ...block.ports.filter((x) => x.from === element.id).map((x) => x.name),
      ].join(', ') || 'nothing'}.</p>
      {definition && (
        <details>
          <summary>About {definition.name}, and try it</summary>
          <ElementHelp key={element.id} definition={definition} own={own} />
        </details>
      )}
      <Editing><button type="button" className="btn danger" onClick={() => onRemove(element.id)}>Remove element</button></Editing>
    </div>
  );
}
