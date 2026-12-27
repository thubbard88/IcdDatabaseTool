import { useEffect, useMemo, useRef } from 'react';
import { toSend } from '../../core/stored/records';
import { keptText, useDrafts } from '../lib/guided';
import type { host } from './host';
import { isDirty, isUnsaved, type State } from './workingCopy';

/** Tells the host what is unsaved, so that it can ask before that is lost. In a browser the page asks by itself. */
export function useTellHost(link: ReturnType<typeof host>, state: State | undefined): void {
  // At once, with every change.
  const dirty = !!state && isDirty(state);
  const unsaved = !!state && isUnsaved(state);
  const { session, version, base, working } = state ?? {};
  useEffect(() => {
    if (!link || session === undefined) return;
    link.postMessage({ type: 'draft', session, version: version!, base: base!, ...(unsaved ? { project: toSend(working!) } : {}) });
  }, [link, session, version, base, working, unsaved]);

  // What a guided workflow is adding is no edit yet, so the host is given it to keep. Nothing is said until there is a
  // draft, or the one kept from last time would be cleared before it is put back.
  const adding = useDrafts();
  const kept = useMemo(() => (link && working ? keptText(working) : undefined), [link, adding, working]);
  const told = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!link || kept === told.current) return;
    told.current = kept;
    link.postMessage({ type: 'signalDraft', ...(kept === undefined ? {} : { text: kept }) });
  }, [link, kept]);

  // In a browser, ask before the tab is closed or reloaded.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
}
