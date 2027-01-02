import { useState, type FormEvent } from 'react';
import { GROUPS } from '../../../core/blocks/logic/definition';
import { ELEMENTS } from '../../../core/blocks/logic/elements';
import { Editing } from '../readOnly/Editing';
import { ElementHelp } from './Help';

/** The elements by group, as their definitions name them, with a search by typing. */

const first = (text: string) => /^.*?[.?!](?=\s|$)/.exec(text)?.[0] ?? text;

export function Palette({ onPlace, why }: { onPlace: (kind: string) => void; /** Why the last one was not placed. */ why?: string }) {
  const [typed, setTyped] = useState('');
  const [about, setAbout] = useState<string>();
  const wanted = typed.trim().toLowerCase();
  const found = ELEMENTS.filter((d) => !wanted || [d.name, d.group, d.help.text].some((x) => x.toLowerCase().includes(wanted)));
  // Enter takes the first whose name begins with what was typed, and else the first that is found.
  const best = found.find((d) => d.name.toLowerCase().startsWith(wanted)) ?? found[0];
  const submit = (e: FormEvent) => { e.preventDefault(); if (wanted && best) onPlace(best.kind); };
  const shown = ELEMENTS.find((d) => d.kind === about);
  return (
    <div className="bk-edit">
      <form className="lg-fields" onSubmit={submit}>
        <label>Search the elements<input name="search" value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus /></label>
        {wanted && best && <span className="secondary">Enter places {best.name}.</span>}
      </form>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
      {!found.length && <p className="secondary">No element has these words. Logic blocks use a closed list: for anything else, use a code block.</p>}
      <div className="lg-groups">
        {GROUPS.filter((g) => found.some((d) => d.group === g)).map((group) => (
          <section key={group} aria-label={group}>
            <h3>{group}</h3>
            <ul className="lg-list">
              {found.filter((d) => d.group === group).map((d) => (
                <li key={d.kind}>
                  <Editing><button type="button" className="btn" title={first(d.help.text)} onClick={() => onPlace(d.kind)}>{d.name}</button></Editing>
                  <button type="button" className="btn quiet" aria-label={`About ${d.name}`} aria-pressed={about === d.kind} onClick={() => setAbout(about === d.kind ? undefined : d.kind)}>?</button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {shown && <section aria-label={`About ${shown.name}`}><h3>{shown.name}</h3><ElementHelp key={shown.kind} definition={shown as never} /></section>}
    </div>
  );
}
