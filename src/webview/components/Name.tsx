import { Fragment } from 'react';
import './name.css';

/** The places where a long name may go on to the next line: after a dot, an underscore or a hyphen. */
export const Breaks = ({ of }: { of: string }) => of.split(/(?<=[._-])/).map((x, i) => <Fragment key={i}>{i > 0 && <wbr />}{x}</Fragment>);

/**
 * The name of a bus, an LRU, a message or a variable in a table. It is not broken while its column can be that wide, so
 * the column is not made narrower than it. Only a longer one goes on to the next line.
 */
export const Name = ({ of }: { of: string }) => <span className="name"><Breaks of={of} /></span>;

/** Several, as `list` puts them: "a, b and c". */
export const Names = ({ of }: { of: readonly string[] }) => of.map((x, i) => <Fragment key={x}>{i === 0 ? '' : i === of.length - 1 ? ' and ' : ', '}<Name of={x} /></Fragment>);
