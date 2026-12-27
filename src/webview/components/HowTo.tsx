import { HOW_TO, pageOf, type HelpPage } from '../lib/help';
import { useRoute } from '../lib/router';
import { host } from '../model/host';

/** The link to the how-to page of the place that is open, or of the part it stands in. Nothing without an extension host, which alone can open a page. */
export function HowTo({ page: of }: { page?: HelpPage }) {
  const route = useRoute();
  const link = host();
  if (!link) return null;
  const page = of ?? pageOf(route, route.param);
  return <button type="button" className="lede-more how-to" onClick={() => link.postMessage({ type: 'help', page })}>{HOW_TO[page]}</button>;
}
