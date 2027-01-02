import { useEffect, useMemo, useRef, useState } from 'react';
import type { Conflict } from '../../../../core/diff';
import type { Project } from '../../../../core/model/types';
import { plural } from '../../../../core/routing';
import { asking, effects, questionsOf, resultOf, sentence, type Question } from './describe';
import { Diagrams, type Shown } from './Diagrams';
import { PickList } from './PickList';
import './compare.css';

/**
 * The questions about the blocks that two people changed, on the diagram and as a list (issue 463). The list alone is
 * enough: each question says what both did, and what each answer does. Nothing is changed before "Use this".
 */

export type Choices = Record<string, 'local' | 'disk'>;
const SIDES = [['local', 'Keep mine'], ['disk', 'Keep the stored one']] as const;
const RESULT = 3;

export function BlockConflicts({ base, mine, stored, conflicts, choices, onChoose, otherChoices, otherOpen, onUse }: {
  base: Project;
  mine: Project;
  stored: Project;
  /** Those about blocks and their types. */
  conflicts: Conflict[];
  /** By `key` of the question, so that an answer holds only as long as it is asked about the same values. */
  choices: Choices;
  onChoose: (key: string, side: 'local' | 'disk') => void;
  /** What was chosen for other data, by the ID of the conflict, and how much of that is open. */
  otherChoices: Choices;
  otherOpen: number;
  onUse: (choices: Choices) => void;
}) {
  const questions = useMemo(() => questionsOf(base, mine, stored, conflicts), [base, mine, stored, conflicts]);
  const open = questions.filter((q) => !choices[q.key]);
  const byId: Choices = { ...otherChoices, ...Object.fromEntries(questions.flatMap((q) => (choices[q.key] ? [[q.id, choices[q.key]]] : []))) };
  const all = !open.length && !otherOpen;

  const [at, setAt] = useState<string>();
  const current = questions.find((q) => q.key === at) ?? questions[0];
  const [shown, setShown] = useState(1);
  const [turned, setTurned] = useState<string>();
  const [item, setItem] = useState<string>();
  const parent = turned ?? current.parent;
  const pick = (key: string) => {
    setAt(key);
    setTurned(undefined);
    setItem(undefined);
    if (shown === RESULT) setShown(1);
  };

  // The stored version can change while a person reads. That is said, and what was answered about old values is asked again.
  const [changed, setChanged] = useState(0);
  const seen = useRef<{ stored: Project; keys: Set<string> }>({ stored, keys: new Set(questions.map((q) => q.key)) });
  useEffect(() => {
    if (seen.current.stored !== stored) setChanged(questions.filter((q) => !seen.current.keys.has(q.key)).length);
    seen.current = { stored, keys: new Set(questions.map((q) => q.key)) };
  }, [stored, questions]);

  const result = useMemo(() => (all ? resultOf(base, mine, stored, byId) : undefined),
    // The answers are all that `byId` is made of.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, base, mine, stored, JSON.stringify(byId)]);
  const versions = useMemo((): Shown[] => [
    { name: 'Base', project: base }, { name: 'Mine', project: mine }, { name: 'Stored', project: stored },
    { name: 'Result', project: result?.merged, why: result ? undefined : 'Answer every question first.' },
  ], [base, mine, stored, result]);
  // The places that are stored now are fixed, so that a block stands where all others see it.
  const places = useMemo(() => [stored, mine, base], [stored, mine, base]);
  const choose = useMemo(() => asking([mine, stored, base], open, parent), [mine, stored, base, open, parent]);

  const list = useRef<HTMLOListElement | null>(null);
  const see = useRef<HTMLButtonElement>(null);
  /** Where the keyboard goes after an answer, once that is drawn. */
  const [to, setTo] = useState<string | null>();
  useEffect(() => {
    if (to === undefined) return;
    setTo(undefined);
    if (to === null) see.current?.focus();
    else (list.current?.children[questions.findIndex((q) => q.key === to)]?.firstElementChild as HTMLElement | undefined)?.focus();
  }, [to, questions]);
  const answer = (q: Question, side: 'local' | 'disk') => {
    onChoose(q.key, side);
    const i = questions.indexOf(q);
    const next = [...questions.slice(i + 1), ...questions.slice(0, i)].find((x) => !choices[x.key]);
    if (next) { pick(next.key); setTo(next.key); } else setTo(null);
  };

  const consequences = useMemo(() => SIDES.map(([side]) => effects(base, mine, stored, current, { ...byId, [current.id]: side })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [base, mine, stored, current.key, JSON.stringify(byId)]);

  const state = (q: Question) => (choices[q.key] === 'local' ? 'mine is kept' : choices[q.key] === 'disk' ? 'the stored one is kept' : 'not answered');

  return (
    <section aria-label="Questions about the blocks" className="cm-view" style={{ marginTop: 12 }}>
      <h3 style={{ margin: 0 }}>Blocks: {plural(questions.length, 'question')}</h3>
      <p role="status" aria-live="polite" className={changed ? 'warn' : 'sr-only'} style={{ margin: 0 }}>
        {changed ? `The stored version changed again. ${changed === 1 ? '1 question is new or asks about other values' : `${changed} questions are new or ask about other values`}. Your other answers are kept.` : ''}
      </p>
      <div className="cm-cols">
        <Diagrams versions={versions} places={places} shown={shown} onShow={setShown} parent={parent} onParent={(p) => { setTurned(p); setItem(undefined); }}
          item={item ?? current.item} onItem={(id) => {
            setItem(id);
            const q = questions.find((x) => x.item === id) ?? questions.find((x) => id !== undefined && x.blocks.includes(id));
            if (q) setAt(q.key);
          }} choose={choose} />
        <div className="cm-side">
          <PickList label="Questions about the blocks" items={questions.map((q) => ({ key: q.key, text: `${q.title} ${state(q)}` }))} at={current.key} onPick={pick} list={(el) => { list.current = el; }} />
          <div className="cm-detail" role="group" aria-label={current.title}>
            <h3>{current.title}</h3>
            <p style={{ margin: 0, fontSize: 13 }}><strong>You:</strong> {sentence(current.mine)}<br /><strong>The other person:</strong> {sentence(current.theirs)}</p>
            {SIDES.map(([side, label], i) => (
              <div key={side} className="cm-choice">
                <button type="button" className="btn" aria-pressed={choices[current.key] === side} aria-describedby={`cm-does-${side}`} onClick={() => answer(current, side)}>{label}</button>
                <ul id={`cm-does-${side}`} aria-label={`What "${label}" does`}>{consequences[i].map((text, n) => <li key={n}>{text}</li>)}</ul>
              </div>
            ))}
          </div>
          <div>
            <button ref={see} type="button" className="btn" disabled={!all} onClick={() => setShown(RESULT)}>See the result</button>{' '}
            <span className="muted" role="status">{open.length ? `${plural(open.length, 'question')} left` : otherOpen ? `Answer the ${plural(otherOpen, 'other value')} above` : 'All answered'}</span>
          </div>
          {shown === RESULT && result && (
            <div className="cm-result">
              <h3>How the program runs, compared with the stored version</h3>
              {result.runs.length ? <ul aria-label="How the program runs">{result.runs.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="muted">The blocks run as in the stored version.</p>}
              <h3 style={{ marginTop: 10 }}>What does not fit</h3>
              {result.wrong.length ? <ul aria-label="What does not fit">{result.wrong.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="muted">Nothing that neither version had by itself.</p>}
              <div style={{ marginTop: 10 }}><button type="button" className="btn primary" onClick={() => onUse(byId)}>Use this</button> <span className="muted">Nothing is stored until you press Save. Undo brings the questions back.</span></div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
