import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { savedAs } from '../lib/savedAs';
import { noRelease } from '../lib/noRelease';
import { endApplied, guideAt, keptText, placeDrafts, restoreDrafts, useDrafts, type Place } from '../lib/guided';
import { Analyst } from '../lib/analyst';
import { fixPaths, openedPaths, pathsWritten } from '../../core/bindings/fixPaths';
import type { ScreenId } from '../../core/places';
import { mergeProjects, missingFrom } from '../../core/commits';
import { releasedChange, releasingChange } from '../../core/instances/edit';
import { subscribeRefused } from '../../core/subscribeGuard';
import { withWords, type ShownConflict } from '../../core/changes';
import { conflictId, diff } from '../../core/diff';
import { NUMBERS } from '../../core/newNumbers';
import { LOOK_IN, NOT_DONE, onlyWrittenDown, onTopOf, overServer, UNSURE, withoutUsed, withWrittenDown, type Act } from '../../core/lasting';
import { changedText, holdsAllText, lostHistoryText } from '../../core/storedWords';
import { cleanName, markChanges, withMarks } from '../../core/people';
import { setBusTypes, withBusTypes } from '../../core/protocols';
import { ask } from '../lib/askedActions';
import { presentIds } from '../../core/usedIds';
import { exportsWait } from '../lib/saveFile';
import { beginAt, currentRoute, forgetRecord, href, navigate, parseHash, type Route } from '../lib/router';
import { named, settled } from '../../core/stored/names';
import { ChangedDirectlyError, keptToShow, received, toSend } from '../../core/stored/records';
import type { Answers, Governed, GovernedAct, Question } from '../../core/model/governed';
import type { Kept, PageAddress, ToWebview } from '../../storage/messages';
import { numberProblems, refusal } from '../../core/stored/storable';
import { CutOff } from '../components/CutOff';
import { handoverLink, pageRun, watchHost } from './cutOff';
import { host, onHostMessage } from './host';
import { afterPress } from './press';
import { emptyProject, isEmptyProject } from '../../core/model/empty';
import { exampleProject } from './sample';
import type { Project } from '../../core/model/types';

/**
 * Holds the project. Screens read `project` and change it with `update`.
 *
 * Every edit, on every screen, goes into a working copy. Nothing is stored
 * until `save` has been confirmed by the host; `undo` steps back one edit and `discard` returns to what was
 * last saved. A commit and a release are stored at once, by `settle`, and are never an edit. Inside the extension, saving writes through the host's
 * repository, and a folder that holds nothing opens as an empty project. The plain
 * browser preview has no folder to open, so it shows the sample, in memory.
 *
 * What screens read refers to devices and buses by name. What goes to and comes
 * from the host refers to them by ID: see core/stored/names.ts.
 */

/** Where the project on screen came from. */
export interface Source extends Kept {
  /** Where the extension keeps the project, as text to show; absent in a browser or with no folder chosen. */
  folder?: string;
  /** False while nothing has been written to the folder yet. */
  stored: boolean;
  /** True in a plain browser, where there is no extension to read or write files. */
  preview?: boolean;
  /** The name recorded with every change, once it is known. */
  user?: string;
  /** The storage cannot be reached, or what it holds cannot be used, at the moment. */
  trouble?: { offline: boolean; message: string };
  /** It is how the folder was when it was last open here, and the folder is still being read. */
  unchecked?: boolean;
  /** The project cannot be edited, and why. See `Access` in storage/repository.ts. */
  readOnly?: string;
  /** How the project stands, when it is governed. */
  governed?: Governed;
}

interface Store {
  /** The working copy: the saved project plus any unsaved edits. */
  project: Project;
  /** The project as last saved or loaded. */
  saved: Project;
  source: Source;
  /** Changes each time a data folder is opened. Anything held outside the project belongs to one session. */
  session: number;
  /** Carries out an edit, as one step that Undo takes back. False when it was refused, with the reason as a notice: it would change a released revision. */
  update: (change: (p: Project) => Project) => boolean;
  /** The same without anything a component puts before `update`, for an edit that was confirmed already. `refused` is told the reason when the answer is false. */
  take: (change: (p: Project) => Project, refused?: (why: string) => void) => boolean;
  /** Commits or releases: stores the edits and what `change` makes of them in one save. Until that is confirmed, nothing on screen has changed. */
  settle: (s: Settling) => void;
  /** Has the server of a governed project do something at once. No edit and no save: unsaved edits stay as they are. `done` is told once, with a whole answer when it was not done. It gives false when there is no place left to show that, and then the bar says it. */
  govern: (act: GovernedAct, done: GovernDone) => void;
  /** Asks the server of a governed project. Rejects with the reason. */
  inquire: <K extends keyof Answers>(question: Extract<Question, { about: K }>) => Promise<Answers[K]>;
  /** The working copy at this moment, also between an edit and the next drawing. */
  current: () => Project;
  /** True when the working copy differs from what is saved. */
  dirty: boolean;
  /** Number of edits that Undo can step back through. */
  edits: number;
  undo: () => void;
  save: () => void;
  /** Records another name from now on. Without one, the editor asks for it; in a browser it is forgotten, and asked where it is needed. */
  setName: (name?: string) => void;
  /** Gives up every unsaved edit. What is stored, committed or not, stays. */
  discard: () => void;
  /** Tells which page is open, for the next time the project is opened. */
  keepPlace: (page: PageAddress) => void;
  /** Asks the editor for a folder, which a project without one can then be saved to. */
  chooseFolder: () => void;
  /** Something that happened to the stored files. */
  notice?: string;
  /** True from pressing Save until the host says how it went, and while the server carries out what `govern` asked for. */
  saving: boolean;
  /** Why the last save did not succeed. The edits are still here and still unsaved. */
  failed?: string;
  /** Values changed both here and in the stored files, differently. */
  conflicts: ShownConflict[];
  /** True while a conflict stands between the edits and saving. */
  blocked: boolean;
  /** Settles every conflict, by conflictId. */
  resolve: (choices: Record<string, 'local' | 'disk'>) => void;
  /** What is being looked at on the Changes screen, kept while other screens are open. */
  review: Review;
  setReview: (r: Review) => void;
  /** A new object each time a data folder is opened. What a screen remembers outside the project belongs to one of these. */
  opening: object;
  /** Results of the checks, to show. Read with `useAnalysis`, which says whether they are of `project`. */
  analyst: Analyst;
}

type GovernDone = (how: { ok: true } | { ok: false; why: string }) => boolean | void;
export type Settled = { ok: true; project: Project } | { ok: false; why: string };
export interface Settling {
  act: Act;
  /** The project that was on screen when it was asked for. Nothing is committed or released of another. */
  seen: Project;
  change: (p: Project) => Project;
  /** Told once, in the same moment as the new project is shown. `why` is a whole answer: that nothing was done, and the reason. */
  done: (how: Settled) => void;
}

export interface Review {
  view?: string;
  /** IDs of changes left out of the next commit. */
  unchecked: string[];
}

/** For a component that gives the screens below it another `update`. */
export const Ctx = createContext<Store | null>(null);
const UNDO_LIMIT = 200;
const CUT_OFF = 'This tab is cut off, so nothing more can be changed in it. See the top of the page.';

interface State {
  /** The opening of the data folder this belongs to. */
  session: number;
  /** Stored revision that `saved` is a copy of. */
  base: string;
  saved: Project;
  /**
   * `saved` with the paths that opening wrote into its names, where it wrote any (core/bindings/fixPaths.ts). It is not
   * saved, and it is no edit of anybody: no step of Undo, and what Discard goes back to. Otherwise either would let a name
   * go to another path without a word.
   */
  opened?: Project;
  working: Project;
  past: Project[];
  /** Counts changes to the working copy. */
  version: number;
  /** The save under way, and exactly what it holds. */
  saving?: { version: number; project: Project; settling?: Pick<Settling, 'act' | 'done'> & { from: Project } };
  /** What the server is carrying out. */
  governing?: { id: number; done: GovernDone };
  /** A stored version that arrived during a save, looked at once the save is settled. */
  waiting?: { disk: Project; revision: string };
  failed?: string;
  conflict?: { disk: Project; revision: string };
  /** See `Source`. Nothing is saved, committed, released or exported meanwhile. */
  unchecked?: boolean;
}

/** An address from the host, with only what this version knows. */
const routeOf = ({ screen, param, target }: PageAddress): Route => ({ ...parseHash(href(screen as ScreenId, param, target)), param });

const addressOf = (r: Route) => href(r.screen, r.param, r.target);

const fresh = (p: Project, at: { session: number; base: string }, opened = p): State => ({ ...at, saved: p, ...(opened === p ? {} : { opened }), working: opened, past: [], version: 0 });
/** What there is before the first edit. */
const startOf = (s: State): Project => s.opened ?? s.saved;
/** The one gate of every edit: IDs for what was made without, and the path of before for a name that the edit would take to another. */
const edited = (p: Project, change: (p: Project) => Project): Project => withBusTypes(p.busTypes, () => {
  const next = change(p);
  return next === p ? settled(p) : fixPaths(settled(next), p);
});

/** The text box being typed in, so a run of keystrokes in one box is a single undo step. */
function typingIn(): Element | null {
  const el = typeof document === 'undefined' ? null : document.activeElement;
  if (!el) return null;
  const text = el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'file', 'button', 'range'].includes((el as HTMLInputElement).type));
  return text ? el : null;
}

const clashes = (saved: Project, working: Project, disk: Project): ShownConflict[] => mergeProjects(saved, working, disk).conflicts.map((c) => withWords(saved, c, [working, disk]));

/** Two versions put together. A name without a path is held against the version it was in: the stored one of before, mine, or theirs. */
function together(s: State, disk: Project, merged: Project): Pick<State, 'saved' | 'opened' | 'working' | 'past' | 'conflict' | 'version'> & { same: boolean } {
  const opened = openedPaths(disk, startOf(s));
  const next = fixPaths(named(merged), startOf(s), s.working, disk);
  const same = diff(keptToShow(opened), keptToShow(next)).length === 0;
  return { same, saved: disk, opened: opened === disk ? undefined : opened, working: same ? opened : next, past: same ? [] : [opened], conflict: undefined, version: s.version + 1 };
}

/** Why `next` cannot take the place of the working copy while a release is being stored. */
const whileReleasing = (s: State, next: Project): string | undefined =>
  s.saving?.settling && releasingChange(s.saving.settling.from.records, s.saving.project.records, s.working.records, next.records);

export function ProjectProvider({ children, initial }: { children: ReactNode; initial?: Project }) {
  const link = initial ? undefined : host();
  // The ref is the truth; the state only makes React draw it. Work with side effects, such as posting a save, reads and
  // writes the ref, so nothing is ever sent from inside a state updater.
  const now = useRef<State | undefined>(undefined);
  // Without the extension there is nothing to load, so the preview starts from the sample.
  if (now.current === undefined && (initial || !link)) now.current = fresh(initial ?? exampleProject(), { session: 0, base: '' });
  const [state, draw] = useState<State | undefined>(now.current);
  // Before any screen below is drawn, so that all of them see the bus types of the project they show.
  setBusTypes(state?.working.busTypes);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [source, setSource] = useState<Source>({ stored: false, preview: !link });
  const [review, setReview] = useState<Review>({ unchecked: [] });
  const [opening, setOpening] = useState<object>(() => ({}));
  const [analyst] = useState(() => new Analyst());
  const lastTyped = useRef<Element | null>(null);
  /** The opening on screen, for work that cannot wait for React to draw it. */
  const place = useRef<Place>({ opening });
  /** The page it opened on. */
  const began = useRef<string | undefined>(undefined);
  // Once the host has gone nothing is changed any more, so that what the page hands over is all there is.
  const [run] = useState(() => (link ? pageRun() : undefined));
  const [cut, setCut] = useState<{ saving: boolean; act?: Act }>();
  const isCut = useRef(false);
  /** `source.readOnly`, for what cannot wait for React to draw it. */
  const locked = useRef<string | undefined>(undefined);
  /** `source.governed`, the same. */
  const governed = useRef<Governed | undefined>(undefined);
  /** `source.kind`, the same. */
  const kind = useRef<string | undefined>(undefined);
  /** What was last said about a commit, a release or a save that was not made. */
  const notDone = useRef<string | undefined>(undefined);
  /** Questions to the server that wait for an answer. */
  const asked = useRef(new Map<number, { took: (answer: never) => void; failed: (why: Error) => void }>());
  const nextAsk = useRef(1);
  /** Why nothing can be released while storage cannot be reached. */
  const offline = useRef<string | undefined>(undefined);
  const put = useCallback((next: State) => {
    if (next.working !== now.current?.working) NUMBERS.use(() => presentIds(next.working));
    exportsWait(!!next.unchecked);
    now.current = next;
    draw(next);
  }, []);

  /** Says what became of the stored version. That something was not made stays in front of it until the next try. */
  const tellChanged = useCallback((text: string) => setNotice((said) => (notDone.current && said?.startsWith(notDone.current) ? `${notDone.current} ${text}` : text)), []);
  const tellNotDone = useCallback((text: string) => {
    notDone.current = text;
    setNotice((said) => [text, said].filter(Boolean).join(' '));
  }, []);

  /** Takes in a newer stored version without losing, or silently overwriting, anything edited here. */
  const takeIn = useCallback((as: State, disk: Project, revision: string) => {
    if (governed.current && !as.conflict && onlyWrittenDown(as.saved, disk)) {
      // Somebody approved or released, which changes nothing that is edited here: no word, and every step of Undo stays.
      const seen = new Map<Project, Project>([[as.saved, disk]]);
      const over = (p: Project) => { const next = seen.get(p) ?? withWrittenDown(disk, as.saved, p); seen.set(p, next); return next; };
      put({ ...as, unchecked: undefined, base: revision, saved: disk, opened: as.opened && over(as.opened), working: over(as.working), past: as.past.map(over), version: as.version + 1 });
      return;
    }
    const s = as.working === startOf(as) ? as : { ...as, working: withoutUsed(disk, as.working) };
    if (s.working === startOf(s)) {
      // What was on screen knows more of the paths than the last commit, which can have come in together with the change.
      const opened = openedPaths(disk, startOf(s));
      // What was shown before the folder was read was never said to be stored.
      const gone = s.unchecked ? [] : missingFrom(s.saved.history, disk.history);
      const said = [gone.length ? lostHistoryText(kind.current, gone) : undefined, pathsWritten(disk, opened)].filter(Boolean).join(' ');
      if (said) tellChanged(said);
      put({ ...fresh(disk, { session: s.session, base: revision }, opened), version: s.version + 1 });
      return;
    }
    let merge;
    try {
      merge = mergeProjects(s.saved, s.working, disk);
    } catch (e) {
      if (!(e instanceof ChangedDirectlyError)) throw e;
      put({ ...s, unchecked: undefined, saving: undefined, failed: e.message });
      return;
    }
    const { merged, conflicts, notes } = merge;
    if (conflicts.length) {
      put({ ...s, unchecked: undefined, saving: undefined, conflict: { disk, revision } });
      return;
    }
    // One step back leads to the stored version: older steps would undo the other person's work too.
    const { same, ...next } = together(s, disk, merged);
    put({ ...s, ...next, unchecked: undefined, saving: undefined, base: revision });
    tellChanged([same ? holdsAllText(kind.current) : `${changedText(kind.current)}. Those changes were added to yours; nothing overlapped. Undo goes back to the stored version.`, ...notes].join(' '));
  }, [put, tellChanged]);

  useEffect(() => {
    if (!link) return;
    const { give, stop: letGo } = afterPress<ToWebview>((m) => {
      const s = now.current;
      if (m.type === 'error') setError(m.message);
      if (m.type === 'user') setSource((src) => ({ ...src, user: m.user }));
      if (m.type === 'navigate') {
        const to = routeOf(m);
        navigate(to.screen, to.param, to.target);
      }
      if (m.type === 'action' && s) {
        if (locked.current) setNotice(locked.current);
        else ask(m, s.working, setNotice);
      }
      if (m.type === 'project') {
        if (s && m.session < s.session) return;
        if (s && m.reason === 'external' && m.session !== s.session) return;
        setError(undefined);
        // Nothing stored yet: start empty. Files that are damaged or incomplete never get here; the host reports them instead.
        const loaded = m.project ? named(received(m.project)) : emptyProject();
        locked.current = m.readOnly;
        governed.current = m.governed;
        kind.current = m.kind;
        offline.current = undefined;
        setSource({ folder: m.folder, name: m.name, kind: m.kind, stored: m.project !== undefined, user: m.user, unchecked: m.unchecked, readOnly: m.readOnly, ...(m.governed ? { governed: m.governed } : {}) });
        if (!s || m.reason === 'load') {
          s?.saving?.settling?.done({ ok: false, why: 'The project was opened again before the answer came. Look at its history to see whether it was stored.' });
          s?.governing?.done({ ok: false, why: 'The project was opened again before the answer came. Look at its events to see whether this was done.' });
          for (const q of asked.current.values()) q.failed(new Error('The project was opened again before the answer came.'));
          asked.current.clear();
          const opened = openedPaths(loaded);
          setNotice(pathsWritten(loaded, opened));
          setReview({ unchecked: [] });
          // Here and not once it is drawn, so that a link that comes right after is not lost with it.
          const same = m.folder !== undefined && m.folder === place.current.folder;
          if (s && !same) endApplied(s.working);
          // Whether a draft is on screen, which stays there whatever is opened.
          const drafting = !!guideAt(currentRoute())?.current();
          if (m.place && (!s || (!same && !drafting))) beginAt(routeOf(m.place));
          // With nothing in it, the only page that says where to start is the first one.
          else if (s && !same && !drafting && isEmptyProject(loaded)) beginAt({ screen: 'philosophy' });
          else if (s) forgetRecord((r) => same || !!guideAt(r));
          began.current = addressOf(currentRoute());
          place.current = { opening: {}, folder: m.folder };
          setOpening(place.current.opening);
          put({ ...fresh(loaded, { session: m.session, base: m.revision }, opened), unchecked: m.unchecked });
        } else if (s.saving || s.governing) put({ ...s, waiting: { disk: loaded, revision: m.revision } });
        else {
          // The page that was left, which what was shown before the check did not have. Not when somebody has moved since.
          if (m.place && s.unchecked && began.current === addressOf(currentRoute())) beginAt(routeOf(m.place));
          takeIn(s, loaded, m.revision);
        }
        return;
      }
      if (!s || !('session' in m) || m.session !== s.session) return;
      if (m.type === 'checked') {
        setSource((src) => ({ ...src, unchecked: undefined }));
        put({ ...s, unchecked: undefined });
        return;
      }
      if (m.type === 'access') {
        const was = locked.current;
        locked.current = m.readOnly;
        governed.current = m.governed;
        setSource(({ governed: _was, ...src }) => ({ ...src, readOnly: m.readOnly, ...(m.governed ? { governed: m.governed } : {}) }));
        // What was said about an edit that was refused no longer holds. Other notices do.
        if (!m.readOnly) setNotice((said) => (said === was ? undefined : said));
        return;
      }
      if (m.type === 'storage') {
        offline.current = m.trouble?.offline ? noRelease(m.trouble.message) : undefined;
        setSource((src) => ({ ...src, trouble: m.trouble }));
        return;
      }
      if (m.type === 'restore') {
        put({ ...s, working: fixPaths(named(received(m.project)), startOf(s)), past: [startOf(s)], version: s.version + 1 });
        return;
      }
      if (m.type === 'savedAs') {
        const stored = named(received(m.project));
        // Nothing edited since, or those edits given up: what is stored is what there is.
        const same = s.version === m.version || s.working === s.saved;
        setError(undefined);
        setSource((src) => ({ ...src, folder: m.folder, name: m.name, kind: m.kind, stored: true }));
        kind.current = m.kind;
        place.current = { ...place.current, folder: m.folder };
        placeDrafts(place.current);
        put({ ...s, failed: undefined, base: m.revision, saved: stored, opened: undefined, ...(same ? { working: stored, past: [] } : { working: withMarks(s.working, stored.lastChanged), past: [stored] }) });
        return;
      }
      if (m.type === 'signalDraft') {
        const failed = restoreDrafts(m.text, s.working, place.current);
        if (!failed.length) return;
        setNotice(failed.map((x) => `The ${x} you were adding when the workbench was closed could not be read, so it was not put back.`).join(' '));
        link.postMessage({ type: 'signalDraft' });
        return;
      }
      if (m.type === 'answer') {
        const q = asked.current.get(m.id);
        asked.current.delete(m.id);
        if (m.answer) q?.took(m.answer.answer as never);
        else q?.failed(new Error(m.why));
        return;
      }
      if (m.type === 'governed') {
        if (s.governing?.id !== m.id) return;
        const { done } = s.governing;
        const { waiting } = s;
        const at: State = { ...s, governing: undefined, waiting: undefined };
        const got = m.stored && { disk: named(received(m.stored.project)), revision: m.stored.revision };
        if (got && m.why === undefined) {
          // Only the server's part is another one. The edits, and the steps of Undo, stay on top of it.
          const seen = new Map<Project, Project>([[s.saved, got.disk]]);
          const over = (p: Project) => { const next = seen.get(p) ?? overServer(got.disk, s.saved, p); seen.set(p, next); return next; };
          put({ ...at, base: got.revision, saved: got.disk, opened: s.opened && over(s.opened), working: over(s.working), past: s.past.map(over), version: s.version + 1 });
        } else {
          put(at);
          if (got) takeIn(at, got.disk, got.revision);
        }
        if (waiting && waiting.revision !== got?.revision) takeIn(now.current!, waiting.disk, waiting.revision);
        const shown = done(m.why === undefined ? { ok: true } : { ok: false, why: m.why });
        // Also in the bar when something came in with it, as that can take away the form that asked.
        if (m.why !== undefined && (got || shown === false)) tellNotDone(m.why);
        return;
      }
      if (!s.saving || s.saving.version !== m.version) return;
      const { project: sent, settling } = s.saving;
      /** Whatever has become of the edits, the commit or the release is not there. */
      const stopped = (why: string, unsure = false) => {
        if (!settling) return;
        const text = unsure ? `${UNSURE[settling.act]} ${why} Look for it in the ${LOOK_IN[settling.act]} before you try again.` : `${NOT_DONE[settling.act]} ${why}`;
        // Also in the bar, as the screen that asked may be gone. After what was said about the stored files.
        tellNotDone(text);
        settling.done({ ok: false, why: text });
      };
      const waiting = s.waiting;
      if (m.type === 'saved') {
        const from = settling?.from ?? sent;
        const at = s.past.indexOf(from);
        // Later edits stay, and stay unsaved. Undo reaches back as far as what was stored.
        // The host marked who changed what. Every version held here gets those marks, so that they are never taken for an edit.
        const stored = m.stored ? named(received(m.stored)) : withMarks(sent, m.lastChanged);
        const onServer = (p: Project) => (m.stored ? overServer(stored, from, p) : p);
        const rebased = (p: Project) => (settling ? onTopOf(stored, onServer(p)) : withMarks(onServer(p), m.lastChanged));
        const later = at >= 0 ? s.past.slice(at + 1).map(rebased) : [];
        if (!settling) savedAs(stored, from);
        const next: State = {
          ...s, saving: undefined, waiting: undefined, failed: undefined, base: m.revision, saved: stored, opened: undefined,
          ...(s.working === from ? { working: stored, past: [] } : { working: rebased(s.working), past: [stored, ...later] }),
        };
        setSource((src) => ({ ...src, stored: true }));
        put(next);
        settling?.done({ ok: true, project: next.working });
        if (waiting && waiting.revision !== m.revision && !m.over?.includes(waiting.revision)) takeIn(next, waiting.disk, waiting.revision);
      } else if (m.type === 'saveFailed') {
        const next: State = { ...s, saving: undefined, waiting: undefined, ...(settling ? {} : { failed: m.message }) };
        put(next);
        if (waiting) takeIn(next, waiting.disk, waiting.revision);
        stopped(m.message, m.unsure);
      } else if (m.project) {
        takeIn({ ...s, saving: undefined, waiting: undefined }, named(received(m.project)), m.revision);
        const again = settling?.act === 'commit' ? 'commit again' : 'release again';
        if (settling) stopped(now.current?.conflict ? `Someone else changed the same values meanwhile. Settle that in the bar at the top, save, and then ${again}.` : `${changedText(kind.current)} meanwhile. Look at what came in, and then ${again}.`);
        else if (now.current!.working !== now.current!.saved) tellNotDone(now.current!.conflict ? 'Nothing was saved. Settle the conflicts below, and then save again.' : 'Nothing was saved yet. Save again to store your edits.');
      } else {
        // Without an edit there would be nothing to save.
        const working = s.working === s.saved ? { ...s.working } : s.working;
        put({ ...s, working, version: s.version + 1, saving: undefined, waiting: undefined, base: m.revision, failed: 'The stored data is gone. Your version is still here; Save again to store it anew.' });
        stopped('The stored data is gone.');
      }
    });
    const stop = onHostMessage(give);
    link.postMessage({ type: 'ready' });
    return () => { stop(); letGo(); };
  }, [link, put, takeIn, tellNotDone]);

  useEffect(() => run && watchHost(run, () => {
    isCut.current = true;
    const s = now.current;
    const settling = s?.saving?.settling;
    s?.governing?.done({ ok: false, why: 'It is not known whether this was done. This tab was cut off before the answer came. Look at the events once the project is open again.' });
    for (const q of asked.current.values()) q.failed(new Error(CUT_OFF));
    asked.current.clear();
    setCut({ saving: !!s?.saving, act: settling?.act });
    if (s?.governing) put({ ...s, governing: undefined, waiting: undefined });
    if (!s?.saving) return;
    // No answer is coming. The working copy does not hold the commit or the release, so what is handed over holds none.
    put({ ...s, saving: undefined, waiting: undefined });
    if (!settling) return;
    const why = `${UNSURE[settling.act]} This tab was cut off before the answer came. What is opened again shows it in the ${LOOK_IN[settling.act]}.`;
    setNotice(why);
    settling.done({ ok: false, why });
  }), [run, put]);

  // Tell the host about unsaved edits at once, so that it can ask before they are lost.
  const dirtyNow = !!state && state.working !== state.saved;
  const { session, version, base, working } = state ?? {};
  useEffect(() => {
    if (!link || session === undefined) return;
    link.postMessage({ type: 'draft', session, version: version!, base: base!, ...(dirtyNow ? { project: toSend(working!) } : {}) });
  }, [link, session, version, base, working, dirtyNow]);

  // What a guided workflow is adding is no edit yet, so the host is given it to keep. Nothing is said until there is a
  // draft, or the one kept from last time would be cleared before it is put back.
  const adding = useDrafts();
  const kept = useMemo(() => (link && working ? keptText(working) : undefined), [link, adding, working]);
  const told = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!link || kept === told.current) return;
    told.current = kept;
    link.postMessage({ type: 'signalDraft', ...(kept === undefined ? {} : { text: kept }) });
  }, [link, kept]);

  // In a browser, ask before the tab is closed or reloaded.
  useEffect(() => {
    if (!dirtyNow) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirtyNow]);

  const take = useCallback((change: (p: Project) => Project, refused?: (why: string) => void): boolean => {
    const typed = typingIn();
    const sameBox = typed !== null && typed === lastTyped.current;
    lastTyped.current = typed;
    const s = now.current;
    if (isCut.current) { refused?.(CUT_OFF); return false; }
    if (!s) { refused?.('No project is open, so nothing was changed.'); return false; }
    const working = edited(s.working, change);
    if (working === s.working) return true;
    if (locked.current) { setNotice(locked.current); refused?.(locked.current); return false; }
    const settles = s.unchecked && (working.history !== s.working.history || working.baselines !== s.working.baselines);
    // The example comes into an empty project with a committed design of its own. That opens a project, and subscribes nobody.
    const loads = isEmptyProject(s.working) && working.committed !== s.working.committed;
    const why = settles ? 'The folder is still being checked. Commit or release once that is done.' : releasedChange(s.saved.records, s.working.records, working.records) ?? whileReleasing(s, working) ?? (loads ? undefined : subscribeRefused(s.working, working));
    if (why) { setNotice(why); refused?.(why); return false; }
    // Typing on in the same box extends the current undo step rather than adding one per keystroke.
    const past = sameBox && s.past.length > 0 ? s.past : [...s.past, s.working].slice(-UNDO_LIMIT);
    put({ ...s, working, past, version: s.version + 1 });
    return true;
  }, [put]);
  const update = useCallback((change: (p: Project) => Project) => take(change), [take]);

  const current = useCallback(() => now.current!.working, []);

  const undo = useCallback(() => {
    lastTyped.current = null;
    const s = now.current;
    // A step that is taken back cannot be made again while nothing can be edited.
    if (!s?.past.length || isCut.current || locked.current) return;
    const working = s.past[s.past.length - 1];
    const why = whileReleasing(s, working);
    if (why) setNotice(why);
    else put({ ...s, working, past: s.past.slice(0, -1), version: s.version + 1 });
  }, [put]);

  const discard = useCallback(() => {
    lastTyped.current = null;
    const s = now.current;
    if (!s || s.saving || s.governing || isCut.current) return;
    // With a conflict open, giving up the edits means taking what is stored.
    const to = s.conflict ? { project: s.conflict.disk, base: s.conflict.revision, opened: openedPaths(s.conflict.disk, startOf(s)) } : { project: s.saved, base: s.base, opened: startOf(s) };
    setNotice(pathsWritten(to.project, to.opened));
    put({ ...fresh(to.project, { session: s.session, base: to.base }, to.opened), version: s.version + 1 });
  }, [put]);

  const keepPlace = useCallback((page: PageAddress) => { if (now.current) link?.postMessage({ type: 'place', session: now.current.session, page }); }, [link]);
  const chooseFolder = useCallback(() => link?.postMessage({ type: 'chooseFolder' }), [link]);

  const setName = useCallback((name?: string) => {
    if (link) link.postMessage({ type: 'name', ...(name === undefined ? {} : { name: cleanName(name) }) });
    else setSource((src) => ({ ...src, user: name === undefined ? undefined : cleanName(name) }));
  }, [link]);

  const { user } = source;
  const save = useCallback(() => {
    lastTyped.current = null;
    const s = now.current;
    if (!s || s.working === s.saved || s.saving || s.governing || s.conflict || s.unchecked || isCut.current || locked.current) return;
    setNotice(undefined);
    // Checked here as well as in storage: on the way to the host NaN would turn into null.
    const problems = numberProblems(s.working);
    if (problems.length) {
      put({ ...s, failed: refusal(problems) });
      return;
    }
    if (!link) {
      const saved = user ? withMarks(s.working, markChanges(keptToShow(s.saved), keptToShow(s.working), user, new Date().toISOString()).lastChanged) : s.working;
      savedAs(saved, s.working);
      put({ ...s, saved, opened: undefined, working: saved, past: [], failed: undefined });
      return;
    }
    put({ ...s, saving: { version: s.version, project: s.working }, failed: undefined });
    link.postMessage({ type: 'save', session: s.session, version: s.version, base: s.base, project: toSend(s.working) });
  }, [link, put, user]);

  const settle = useCallback(({ act, seen, change, done }: Settling) => {
    lastTyped.current = null;
    const s = now.current;
    const stop = (why: string) => done({ ok: false, why: `${NOT_DONE[act]} ${why}` });
    if (isCut.current) return stop(CUT_OFF);
    if (!s) return stop('No project is open.');
    if (locked.current) return stop(locked.current);
    if (act !== 'commit' && offline.current) return stop(offline.current);
    if (s.unchecked) return stop('The folder is still being checked. Try again once that is done.');
    if (s.saving || s.governing) return stop('A save is under way. Try again once it is done.');
    if (s.conflict) return stop('Settle the conflicts in the bar at the top first.');
    if (s.working !== seen) return stop('The project changed just now. Look at it as it is, and try again.');
    const made = edited(s.working, change);
    if (made === s.working) return stop('What was chosen cannot go by itself.');
    const barred = subscribeRefused(s.working, made);
    if (barred) return stop(barred);
    const problems = numberProblems(made);
    if (problems.length) return stop(refusal(problems));
    setNotice(undefined);
    if (!link) {
      const stored = user ? withMarks(made, markChanges(keptToShow(s.saved), keptToShow(made), user, new Date().toISOString()).lastChanged) : made;
      put({ ...s, saved: stored, opened: undefined, working: stored, past: [], version: s.version + 1, failed: undefined });
      return done({ ok: true, project: stored });
    }
    put({ ...s, saving: { version: s.version, project: made, settling: { act, done, from: s.working } }, failed: undefined });
    link.postMessage({ type: 'save', session: s.session, version: s.version, base: s.base, project: toSend(made), act });
  }, [link, put, user]);

  const govern = useCallback<Store['govern']>((act, done) => {
    const s = now.current;
    const stop = (why: string) => done({ ok: false, why });
    if (isCut.current) return stop(CUT_OFF);
    if (!s || !link || !governed.current) return stop('This project is not governed.');
    if (s.unchecked) return stop('The project is still being read. Try again once that is done.');
    if (s.saving || s.governing) return stop('A save is under way. Try again once it is done.');
    if (s.conflict) return stop('Settle the conflicts in the bar at the top first.');
    const id = nextAsk.current++;
    setNotice(undefined);
    put({ ...s, governing: { id, done } });
    link.postMessage({ type: 'govern', session: s.session, id, base: s.base, act });
  }, [link, put]);

  const inquire = useCallback<Store['inquire']>((question) => new Promise((took, failed) => {
    const s = now.current;
    if (isCut.current || !s || !link || !governed.current) return failed(new Error(isCut.current ? CUT_OFF : 'This project is not governed.'));
    const id = nextAsk.current++;
    asked.current.set(id, { took: took as (answer: never) => void, failed });
    link.postMessage({ type: 'question', session: s.session, id, question });
  }), [link]);

  const resolve = useCallback((choices: Record<string, 'local' | 'disk'>) => {
    const s = now.current;
    if (!s?.conflict || isCut.current) return;
    const { disk, revision } = s.conflict;
    const { merged, conflicts, notes } = mergeProjects(s.saved, s.working, disk, choices);
    if (conflicts.some((c) => !choices[conflictId(c)])) return;
    lastTyped.current = null;
    const { same, ...next } = together(s, disk, merged);
    put({ ...s, ...next, base: revision });
    setNotice([same ? 'The stored version was kept.' : 'Combined with the stored version. Save to store the result.', ...notes].join(' '));
  }, [put]);

  const store = useMemo<Store | null>(
    () => (state ? {
      project: state.working, saved: state.saved, source, session: state.session, update, take, settle, govern, inquire, current, undo, save, setName, discard, keepPlace, chooseFolder, notice, resolve, review, setReview, opening, analyst,
      dirty: state.working !== state.saved, edits: state.past.length, saving: !!(state.saving || state.governing), failed: state.failed,
      conflicts: state.conflict ? clashes(state.saved, state.working, state.conflict.disk) : [], blocked: !!state.conflict,
    } : null),
    [state, source, update, take, settle, govern, inquire, current, undo, save, setName, discard, keepPlace, chooseFolder, notice, resolve, review, opening, analyst],
  );

  // Not before it is needed: it holds the whole of what is not saved.
  const handover = useCallback(() => {
    const s = now.current;
    return s ? handoverLink(run!.run, { ...s, folder: source.folder, stored: source.stored }) : `command:icdWorkbench.takeOver`;
  }, [run, source.folder, source.stored]);
  const cutOff = cut && <CutOff link={handover} edits={state?.past.length ?? 0} unsaved={!!state && state.working !== state.saved} saving={cut.saving} act={cut.act} />;

  if (!store) {
    return (
      <>
      {cutOff}
      <main className="page">
        <p className={error ? 'callout error' : 'muted'} role="status">
          {error ? `The project could not be loaded. ${error}` : 'Loading project…'}
        </p>
      </main>
      </>
    );
  }
  return (
    <Ctx.Provider value={store}>
      {cutOff}
      {/* Always there, so that nothing on screen is drawn anew, and lost, when the page is cut off. */}
      <div style={{ display: 'contents' }} inert={!!cut}>
        {error && (
          <p className="callout error" role="alert" style={{ margin: '12px 28px 0' }}>
            {error}
          </p>
        )}
        {children}
      </div>
    </Ctx.Provider>
  );
}

export function useProject(): Store {
  const store = useContext(Ctx);
  if (!store) throw new Error('useProject must be used inside ProjectProvider');
  return store;
}
