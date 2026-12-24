import { expect, it } from 'vitest';
import { designOf } from '../src/storage/migrate';
import { addMessage, addSubsystem, addToMessage, deleteMessage, deleteSubsystem, editMessage, messageForm, renameSubsystem, takeOut } from '../src/webview/lib/editMessage';
import { clearLeftovers, deleteSignal, editSignal, formOf, replaceSignal, replacementOf, setValidity } from '../src/webview/lib/editSignal';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { stored } from '../src/storage/names';

/** Writing to a frozen object throws, so an edit that changes its project in place fails here. */
function freeze<T>(x: T): T {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(freeze); }
  return x;
}

it('no edit of a signal, message or subsystem changes the project it is given, since check results are kept per project', () => {
  const draft = freeze(sampleProject());
  const clean = freeze((() => { const p = sampleProject(); return { ...p, committed: designOf(stored(p)) }; })());
  const bare = freeze({ ...sampleProject(), baselines: [], committed: { ...designOf(sampleProject()), signals: [], messages: [] } } as Project);
  const edits: Record<string, (p: Project) => Project> = {
    editSignal: (p) => editSignal(p, 'ICD-SIG-0611', { ...formOf(p.signals.find((s) => s.id === 'ICD-SIG-0611')!), name: 'Airspeed', max: '600' }),
    replaceSignal: (p) => replaceSignal(p, 'ICD-SIG-0611', { ...formOf(p.signals.find((s) => s.id === 'ICD-SIG-0611')!), latencyMs: '7' }),
    setValidity: (p) => setValidity(p, 'ICD-SIG-0611', { validWhen: 'Always', staleAfter: '', valueOnLoss: '', positiveDirection: '', owner: 'Air data' }),
    clearLeftovers: (p) => clearLeftovers(freeze({ ...p, messages: [] }), 'ICD-SIG-0611'),
    addSubsystem: (p) => addSubsystem(p, 'Fuel'),
    renameSubsystem: (p) => renameSubsystem(p, p.subsystems[0].id, 'Air'),
    deleteSubsystem: (p) => deleteSubsystem(p, 'eec'),
    addMessage: (p) => addMessage(p, { ...messageForm(p), name: 'Fuel_Status', subsystem: p.subsystems[0].id }),
    editMessage: (p) => editMessage(p, 'ICD-MSG-0142', { ...messageForm(p, p.messages.find((m) => m.id === 'ICD-MSG-0142')), name: 'Air' }),
    addToMessage: (p) => addToMessage(p, 'ICD-MSG-0170', 'ICD-SIG-0611'),
    takeOut: (p) => takeOut(p, 'ICD-MSG-0142', 'ICD-SIG-0611')?.project ?? p,
  };
  for (const p of [draft, clean, bare]) {
    for (const [name, edit] of Object.entries(edits)) expect(() => edit(p), name).not.toThrow();
    for (const s of p.signals) { deleteSignal(p, s.id); replacementOf(p, s.id, { ...formOf(s), description: 'Other' }); }
    for (const m of p.messages) deleteMessage(p, m.id);
  }
  // An edit that was refused proves nothing, so each has to have done something.
  for (const [name, edit] of Object.entries(edits)) expect([draft, clean, bare].some((p) => edit(p) !== p), name).toBe(true);
  const spare = freeze(addSubsystem(addMessage(draft, { ...messageForm(draft), name: 'Fuel_Status', subsystem: 'air' }), 'Fuel'));
  expect(deleteMessage(spare, 'ICD-MSG-100000').messages).toHaveLength(draft.messages.length);
  const loose = freeze({ ...draft, signals: [...draft.signals, { ...draft.signals[0], id: 'ICD-SIG-0999', name: '[Loose]' }] });
  expect(deleteSignal(loose, 'ICD-SIG-0999').signals).toHaveLength(draft.signals.length);
});
