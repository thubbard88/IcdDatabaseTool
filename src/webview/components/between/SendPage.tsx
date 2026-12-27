import { deviceById } from '../../../core/routing';
import { navigate } from '../../lib/router';
import type { Target } from '../../../core/places';
import { useInstances } from '../../model/instances';
import { keptDesign } from '../../../core/stored/records';
import { useProject } from '../../model/store';
import { Page, PageHead } from '../ui';
import { Between } from './Between';

/** The same form on a page of its own, for Add message where the message is defined already. */
export function SendPage({ target }: { target?: Target }) {
  const view = useInstances();
  const { project, current } = useProject();
  return (
    <Page>
      <PageHead title="Send a message" lede="A message that is defined, or a new one, from one LRU to others." />
      <Between
        view={view} from={target?.publisher && deviceById(project, target.publisher)?.uid}
        onDone={(_said, { from, definition }) => navigate('messages', keptDesign(current()).messages.find((m) => m.publisher === from && m.definition === definition)?.id)}
        onCancel={() => navigate('messages')}
      />
    </Page>
  );
}
