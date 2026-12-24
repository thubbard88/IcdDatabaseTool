import type { Project } from '../../model/types';
import { busByName, deviceById, messageById, signalById } from '../routing';

/** Which results a report shows. It never changes how they are worked out: every bus keeps all of its traffic. */

export type ScopeKind = 'project' | 'signal' | 'message' | 'bus' | 'receiver';

export interface Scope {
  kind: ScopeKind;
  /** Signal or message ID, bus name or LRU. Absent for the whole project. */
  id?: string;
}

/** The results a filter can ask for. Overloaded and incomplete ones are never among those within the limit. */
export type ResultFilter = 'all' | 'late' | 'overloaded' | 'incomplete' | 'within' | 'estimated';

export interface Filter {
  text: string;
  result: ResultFilter;
}

export const NO_FILTER: Filter = { text: '', result: 'all' };

export const RESULT_LABEL: Record<ResultFilter, string> = {
  all: 'All results', late: 'Over the limit', overloaded: 'Overloaded', incomplete: 'Incomplete', within: 'Within the limit', estimated: 'Estimated',
};

/** What a scope and a search are matched against. */
export interface Matchable {
  signalId: string;
  messageId: string;
  receiver: string;
  buses: string[];
  /** Everything a search looks through. */
  text: string;
}

export function inScope(s: Scope, x: Matchable): boolean {
  switch (s.kind) {
    case 'project': return true;
    case 'signal': return x.signalId === s.id;
    case 'message': return x.messageId === s.id;
    case 'bus': return x.buses.includes(s.id ?? '');
    case 'receiver': return x.receiver === s.id;
  }
}

export const matchesText = (f: Filter, x: Matchable) => x.text.toLowerCase().includes(f.text.trim().toLowerCase());

/** The scope in words, or why it cannot be used. */
export function scopeText(p: Project, s: Scope): { text: string; problem?: string } {
  const named = (what: string, name: string | undefined): { text: string; problem?: string } =>
    !s.id ? { text: `No ${what} chosen`, problem: `Choose a ${what} for the report.` }
      : name === undefined ? { text: `${s.id}, not found`, problem: `${s.id} is not a ${what} in this version of the project. Choose another.` }
        : { text: `${what[0].toUpperCase()}${what.slice(1)} ${name}${name === s.id ? '' : ` (${s.id})`}` };
  const id = s.id ?? '';
  switch (s.kind) {
    case 'project': return { text: 'Whole project' };
    case 'signal': return named('signal', signalById(p, id)?.name);
    case 'message': return named('message', messageById(p, id)?.name);
    case 'bus': return named('bus', busByName(p, id)?.name);
    case 'receiver': return named('receiver', deviceById(p, id)?.id);
  }
}
