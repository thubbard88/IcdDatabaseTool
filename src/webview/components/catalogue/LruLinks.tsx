import { descriptionOf } from '../../lib/editPlaces';
import type { InstanceDesign } from '../../../core/instances/types';
import { Go } from '../../lib/router';
import type { Project } from '../../../core/model/types';

/** An installed LRU as a row leads to it: its page, where what is set for it is changed, and its description if it has one. */
export function LruLinks({ project, design, name, from }: { project: Project; design: InstanceDesign; name: string; /** What the way back is called. */ from: string }) {
  const description = descriptionOf(project, design, name);
  return (
    <>
      <Go to="devices" param={name} comeBack={{ label: from }}>{name}</Go>
      {description && <> · <Go to="devices" target={description} comeBack={{ label: from }} aria-label={`Description of ${name}`}>description</Go></>}
    </>
  );
}
