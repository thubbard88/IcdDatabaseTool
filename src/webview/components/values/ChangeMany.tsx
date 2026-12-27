import { useMemo } from 'react';
import { calledWithSource } from '../../../core/sources';
import type { Message, Signal } from '../../../core/model/types';
import { useProject } from '../../model/store';
import { EditSeveral } from '../bulk/EditSeveral';

/** Sets needed values on several signals of a message, as one edit. */
export function ChangeMany({ message, signals, onClose, onDone }: { message: Message; signals: Signal[]; onClose: () => void; onDone: (text: string) => void }) {
  const { project } = useProject();
  const within = useMemo(() => ({ ids: new Set(signals.map((s) => s.id)), where: 'This message does not hold it. Paste it on the page Signals.' }), [signals]);
  return (
    <EditSeveral
      ticks name="Set rate or delay of several signals" title={`Set rate or delay of several signals in ${calledWithSource(project, message)}`}
      about="This changes the logical layer: what the signals need, in every message that holds them. The rate each bus sends at is set apart, under Edit on a signal."
      signals={signals} fields={['rateHz', 'latencyMs', 'endToEndMs']} within={within} onClose={onClose} onDone={onDone}
    />
  );
}
