import { useMemo } from 'react';
import { bindingEffect } from '../../lib/bindings/follow';
import type { Project } from '../../model/types';

/** In the preview of an edit: what it does to signal bindings, in numbers by target. Nothing where it touches none. */
export const BindingLines = ({ of = [] }: { of?: string[] }) => <>{of.map((text) => <p key={text}>{text}</p>)}</>;

export function BindingEffect({ before, after }: { before: Project; after: Project }) {
  return <BindingLines of={useMemo(() => bindingEffect(before, after), [before, after])} />;
}
