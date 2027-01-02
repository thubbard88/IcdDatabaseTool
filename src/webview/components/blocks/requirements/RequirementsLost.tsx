import { requirementsLost } from '../../../../core/blocks/requirements';
import { useProject } from '../../../model/store';

const SHOWN = 20;

/**
 * What the removal of these blocks, and of those inside them, takes from requirements. It goes into the question before
 * a removal, beside what goes with the blocks. Nothing where nothing is lost.
 */
export function RequirementsLost({ blocks }: { blocks: readonly string[] }) {
  const { project } = useProject();
  const lost = requirementsLost(project, blocks);
  if (!lost.length) return null;
  return (
    <>
      <p className="warn">Requirements that lose their block:</p>
      <ul aria-label="Requirements that lose their block">
        {lost.slice(0, SHOWN).map((x) => <li key={`${x.level} ${x.id}`}>{x.text}</li>)}
        {lost.length > SHOWN && <li>And {lost.length - SHOWN} more.</li>}
      </ul>
    </>
  );
}
