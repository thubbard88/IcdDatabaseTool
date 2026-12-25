import { useMemo } from 'react';
import { enterPanel } from '../../lib/panel';
import { findingsOf } from '../../lib/recordFindings';
import { openTarget } from '../../lib/routeTarget';
import { currentRoute, select } from '../../lib/router';
import { useView } from '../../lib/useView';
import { useProject } from '../../model/store';
import { RouteInspector } from '../interfaces/RouteInspector';
import { Findings } from './Findings';
import type { InspectorProps } from './Inspector';
import { Gone } from './parts';
import { useReadOnly } from '../readOnly/Editing';

/** Whether the matrix is under Edit. It is Routing that says so, and nobody else offers it. */
export const EDITING = 'routing/editing';
const about = findingsOf('message');

/** A message at one device, or as a whole: how it gets there and what stands in the way. */
export function RouteProperties({ id, path }: InspectorProps) {
  const { project } = useProject();
  const [editing] = useView(EDITING, false);
  const readOnly = useReadOnly();
  const { at, notes } = useMemo(() => openTarget(project, id, { ...path, message: id }), [project, id, path]);
  const onRouting = currentRoute().screen === 'routing';
  if (!at) return <Gone id={id} what="message" onClear={() => select(undefined, !onRouting)} />;
  return (
    <>
      <RouteInspector
        at={at} notes={notes} editable={onRouting && editing && !readOnly} locked={readOnly ?? (onRouting ? 'Switch the matrix to Edit to apply it.' : 'Apply it on Routing, under Edit.')}
        // The button that was pressed goes with the message it was in.
        onSelect={(next) => { select({ message: next.messageId, receiver: next.device }, !onRouting); enterPanel(); }}
      />
      <Findings id={id} what="message" of={about} />
    </>
  );
}
