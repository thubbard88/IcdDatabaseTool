import { bindingsOfSignal } from '../../../core/bindings/follow';
import { useEffect, useRef, useState } from 'react';
import { linksLost } from '../../../core/blocks/bindings';
import { clearLeftovers, deleteSignal, fixedIn, leftoverMappings, signalReferences } from '../../../core/editSignal';
import { navigate, useRoute } from '../../lib/router';
import { plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import type { Signal } from '../../../core/model/types';
import { Ask } from './Ask';
import { SignalChange, wayText } from './SignalChange';
import { applied, leaving } from '../../lib/openEdits';
import { Editing } from '../readOnly/Editing';

/** How the box of each linked field begins. The last five are those of core/eligibility.ts. */
const LINKED: Record<string, string> = { latencyMs: 'Specified delay', endToEndMs: 'End-to-end limit', type: 'Type', unit: 'Unit', range: 'Minimum', resolution: 'Resolution', rate: 'Required rate', values: 'Enumeration values' };

/**
 * Edits, replaces or deletes a signal. Which of the first two depends on whether it is committed. `onMoved` is told where
 * to go on: the signal that replaced it, or nowhere once it is deleted. Without it, that is the page of the one, or the list.
 */
export function SignalEditor({ signal: s, onMoved = (id) => navigate('signals', id) }: { signal: Signal; onMoved?: (id?: string) => void }) {
  const { project: p, update } = useProject();
  const [open, setOpen] = useState<'edit' | 'replace' | 'delete'>();
  const asker = useRef<HTMLElement | null>(null);
  const fixed = fixedIn(p, s.id);
  const start = (what: typeof open, from: HTMLElement) => {
    leaving(() => {
      asker.current = from;
      setOpen(open === what ? undefined : what);
    }, 'signal');
  };
  const close = () => {
    setOpen(undefined);
    asker.current?.focus();
  };
  const way = fixed ? 'replace' : 'edit';
  // A link to the specified delay or the end-to-end limit opens the form at that box.
  const route = useRoute();
  const bar = useRef<HTMLDivElement>(null);
  const wanted = route.screen === 'signals' && route.param === s.id && !s.retiredBy ? LINKED[route.target?.field ?? ''] : undefined;
  useEffect(() => { if (wanted) setOpen(way); }, [route]);
  useEffect(() => {
    if (!wanted || open !== way) return;
    const box = wanted === LINKED.values ? bar.current?.querySelector<HTMLElement>('[data-field="enumValues"]')
      : [...(bar.current?.querySelectorAll('label') ?? [])].find((l) => l.textContent?.startsWith(wanted))?.querySelector<HTMLElement>('input, select');
    box?.scrollIntoView?.({ block: 'center' });
    box?.focus();
  }, [route, open]);
  const leftover = open === 'delete' ? leftoverMappings(p, s.id).length : 0;
  const software = linksLost(p, [s.id]);

  return (
    <div className="edit-bar" ref={bar}>
      <div className="edit-bar-head">
        <p className="secondary">
          {wayText(p, s)}
        </p>
        <div className="row"><Editing>
          {!s.retiredBy && <button type="button" className="btn" aria-expanded={open === way} onClick={(e) => start(way, e.currentTarget)}>{fixed ? 'Replace signal' : 'Edit definition'}</button>}
          <button type="button" className="btn" aria-expanded={open === 'delete'} onClick={(e) => start('delete', e.currentTarget)}>Delete signal</button>
        </Editing></div>
      </div>

      {open === way && <SignalChange key={way} signal={s} onClose={close} onDone={(id) => { if (id === s.id) return close(); applied('signal'); onMoved(id); }} />}
      {open === 'delete' && (
        <Ask
          title={`Delete ${s.name}?`} refused={`${s.name} cannot be deleted`} references={signalReferences(p, s.id)} action="Confirm deletion" onCancel={close}
          onDo={() => {
            update((q) => deleteSignal(q, s.id));
            onMoved();
          }}
        >
          {bindingsOfSignal(p, s.id) && <p>{bindingsOfSignal(p, s.id)}</p>}
          {software && <p>{software}</p>}
          {leftover > 0 ? (
            <div className="row">
              <Editing><button type="button" className="btn" onClick={() => update((q) => clearLeftovers(q, s.id))}>Clear {plural(leftover, 'software mapping')}</button></Editing>
              <span className="secondary">No message holds this signal, so no LRU uses {leftover === 1 ? 'it' : 'them'} any more.</span>
            </div>
          ) : signalReferences(p, s.id).length === 0 && <p>{software ? 'Nothing else' : 'Nothing'} refers to it. {s.id} is never used again.</p>}
        </Ask>
      )}
    </div>
  );
}
