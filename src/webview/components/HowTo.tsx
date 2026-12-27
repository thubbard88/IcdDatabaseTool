import { HOW_TO, PAGE_OF } from '../lib/help';
import { useRoute } from '../lib/router';
import { host } from '../model/host';

/** The link to the how-to page of the screen that is open. Nothing without an extension host, which alone can open a page. */
export function HowTo() {
  const { screen } = useRoute();
  const link = host();
  if (!link) return null;
  const page = PAGE_OF[screen];
  return <button type="button" className="lede-more" onClick={() => link.postMessage({ type: 'help', page })}>{HOW_TO[page]}</button>;
}
