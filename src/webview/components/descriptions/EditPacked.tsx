import { useState } from 'react';
import { takesWords, type WordDraft } from '../../lib/descriptions/entry';
import { draftOf, repack, type Packed } from '../../lib/descriptions/repack';
import { definitionRevision } from '../../../core/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import type { Added } from './EntryForm';
import { FrameForm, type TypedFrame } from './FrameForm';
import { WordForm } from './WordForm';

/** The form of a word or frame filled with one that exists. It is changed in its place, or in a new revision of what is released. */
export function EditPacked({ view, at, name, onDone, onClose }: { view: InstanceView; at: Packed; /** "label 206" */ name: string; onDone: (x: Added) => void; onClose: () => void }) {
  const { design, project } = view;
  // As it was when the form opened: what is typed goes over it.
  const [draft] = useState(() => draftOf(project, design, at));
  if ('why' in draft) return <p className="warn" role="alert">{name} cannot be edited here. {draft.why}</p>;
  const r = definitionRevision(design, at.definition);
  const props = { view, place: { type: at.type, port: at.port, ...(at.revisionId ? { revisionId: at.revisionId } : {}) }, edits: at, copy: draft, onAdded: onDone, onClose };
  const as = { title: `Edit ${name}`, note: r ? `${r.name} ${r.label}` : '', save: r?.state === 'released' ? 'Apply as a new revision' : 'Apply' };
  return takesWords(at.port)
    ? <WordForm {...props} as={{ ...as, enter: (d, newId, word: WordDraft) => repack(project, d, at, { word }, newId) }} />
    : <FrameForm {...props} as={{ ...as, enter: (d, newId, frame: TypedFrame) => repack(project, d, at, { frame }, newId) }} />;
}
