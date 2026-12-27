import type { Link } from '../../../core/endToEndPath';
import { Go } from '../../lib/router';

/** The link to where an input is changed, with the way back to this page. */
export const Mend = ({ link, about }: { link: Link; about: string }) => (
  <Go to={link.screen} param={link.param} target={link.target} comeBack={{ label: 'End to end' }} aria-label={`${link.text}: ${about}`}>{link.text}</Go>
);
