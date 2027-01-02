import { useMemo, useState } from 'react';
import { caseType } from '../../../core/blocks/logic/cases';
import type { Definition } from '../../../core/blocks/logic/definition';
import type { ElementOptions } from '../../../core/blocks/logic/elements';
import { rowsOf } from '../../../core/blocks/logic/rows';
import { faceOf, prepare } from '../../../core/blocks/logic/rules';
import type { DataType, Logic, LogicElement } from '../../../core/blocks/logic/types';
import { TryIt } from './TryIt';
import { valueText } from './words';

/** What a person reads about one element, and "Try it" for it alone. All comes from its definition. */

interface Example {
  says: string;
  element: LogicElement;
  types: readonly DataType[];
  dt: number | undefined;
  rows?: ReturnType<typeof rowsOf>;
}

/** The element by itself in a block: a port of the block to each of its ports. */
function alone({ element, types }: Example): Logic {
  const inputs = types.map((type, i) => ({ id: `p${i + 1}`, name: `port ${i + 1}`, type }));
  return { inputs, outputs: [], elements: [{ ...element, id: 'e' }], lines: inputs.map((p, i) => ({ id: `e.${i + 1}`, from: { port: p.id }, to: { element: 'e', at: i + 1 } })) };
}

/** What one example says about its options, for two with the same words. */
const exampleOf = (definition: Definition<ElementOptions>, i: number): Example => {
  const c = definition.cases[i];
  const element = { id: 'e', kind: definition.kind, ...c.options } as LogicElement;
  return { says: `${c.says}: ${faceOf(element)}`, element, types: c.in.map(caseType), dt: c.dt, rows: rowsOf(c) };
};

/** `own` is a placed element with what is fed into it, when all of that is known. */
export function ElementHelp({ definition, own }: { definition: Definition<ElementOptions>; own?: { element: LogicElement; types: readonly DataType[]; dt: number | undefined } }) {
  const all = useMemo(() => [
    ...(own ? [{ says: 'This element, with its options', ...own }] as Example[] : []),
    ...definition.cases.map((_, i) => exampleOf(definition, i)),
  ], [definition, own]);
  const [chosen, setChosen] = useState(0);
  const example = all[chosen] ?? all[0];
  const logic = useMemo(() => example && alone(example), [example]);
  const [row, setRow] = useState(-1);
  const [filled, setFilled] = useState<Record<string, string>>();
  const choose = (i: number) => { setChosen(i); setRow(-1); setFilled({}); };
  const fill = () => {
    const next = (row + 1) % example.rows!.length;
    setRow(next);
    setFilled(Object.fromEntries(example.rows![next].in.map((v, i) => [`p${i + 1}`, valueText(example.types[i], v).replace(/^\[|\]$/g, '')])));
  };
  const shape = logic && prepare(logic).shapes.get('e');
  const { text, formula, limits } = definition.help;
  return (
    <div className="lg-help">
      <p>{text}</p>
      {formula && <p><strong>Formula:</strong> {formula}</p>}
      {limits && <p><strong>Limits:</strong> {limits}</p>}
      {definition.portNames && <p><strong>Ports:</strong> {definition.portNames.map((n, i) => `${i + 1} ${n}`).join(', ')}.</p>}
      {logic && (
        <>
          <h3>Try it</h3>
          <div className="bk-field"><label><span>Example</span> <select value={chosen} onChange={(e) => choose(Number(e.target.value))}>{all.map((x, i) => <option key={i} value={i}>{x.says}</option>)}</select></label></div>
          <TryIt key={chosen} logic={logic} dt={example.dt} filled={filled} shows={[{ label: 'What it gives', source: { element: 'e' }, shape }]}>
            {example.rows && logic.inputs.length > 0 && <button type="button" className="btn" onClick={fill}>Next row of the example</button>}
          </TryIt>
        </>
      )}
    </div>
  );
}
