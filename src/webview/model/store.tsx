import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { savedAs } from '../lib/savedAs';
import { endApplied, guideAt, placeDrafts, restoreDrafts, type Place } from '../lib/guided';
import { Analyst } from '../lib/analyst';
import type { Unfit } from '../../core/together';
import type { ScreenId } from '../../core/places';
import type { ShownConflict } from '../../core/changes';
import { NUMBERS } from '../../core/newNumbers';
import { NOT_DONE, type Act } from '../../core/lasting';
import { cleanName } from '../../core/people';
import { setBusTypes } from '../../core/protocols';
import { ask } from '../lib/askedActions';
import { presentIds } from '../../core/usedIds';
import { exportsWait } from '../lib/saveFile';
import { beginAt, currentRoute, forgetRecord, href, navigate, parseHash, type Route } from '../lib/router';
import { sumsAhead } from '../../core/contentSum';
import { named } from '../../core/stored/names';
import { received, toSend } from '../../core/stored/records';
import type { Answers, GovernedAct, Question } from '../../core/model/governed';
import { heardCompared, heardSaid, heardSaved, resetBlockFiles } from './blockFiles';
import { keepRequirementFiles } from './requirementFiles';
import type { PageAddress, ToWebview } from '../../storage/messages';
import { CutOff } from '../components/CutOff';
import { handoverLink, pageRun, watchHost } from './cutOff';
import { fromHost, HandOver, putTogether } from './handOver';
import { host, onHostMessage } from './host';
import { afterPress } from './press';
import { emptyProject, isEmptyProject } from '../../core/model/empty';
import { exampleProject } from './sample';
import type { Project } from '../../core/model/types';
import { Questions } from './questions';
import { say, sayChanged, sayNotDone, sayStored, unsay, type Said } from './said';
import { cameFrom, offlineWhy, placedIn, withRights, type Source } from './source';
import { useTellHost } from './tellHost';
import * as copy from './workingCopy';
import type { Effect, GovernDone, Settling, State, Step } from './workingCopy';

/**
 * Holds the project. Screens read `project` and change it with `update`.
 *
 * Every edit, on every screen, goes into a working copy. Nothing is stored
 * until `save` has been confirmed by the host; `undo` steps back one edit and `discard` returns to what was
 * last saved. A commit and a release are stored at once, by `settle`, and are never an edit. Inside the extension, saving writes through the host's
 * repository, and a folder that holds nothing opens as an empty project. The plain
 * browser preview has no folder to open, so it shows the sample, in memory.
 *
 * What can become of the working copy is in workingCopy.ts, of where it came from in source.ts, and of the notices in
 * said.ts. This is the shell around them: it holds what is so now, hears the host, and carries out what is to be done.
 *
 * What screens read refers to devices and buses by name. What goes to and comes
 * from the host refers to them by ID: see core/stored/names.ts.
 */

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
  /** The next edit is a step of Undo of its own, also when the keyboard is still in the box of the edit before. For a value that is taken over as a whole. */
  newStep: () => void;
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
  /** Something that happened to the stored files. Several lines say several things. */
  notice?: string;
  /** What the notice is about, to go there: a record on Changes, or none in particular. */
  see?: { record?: string };
  /** True from pressing Save until the host says how it went, and while the server carries out what `govern` asked for. */
  saving: boolean;
  /** Why the last save did not succeed. The edits are still here and still unsaved. */
  failed?: string;
  /** Values changed both here and in the stored files, differently. */
  conflicts: ShownConflict[];
  /** What does not fit since others' work came in, and no save has said yet. */
  unasked?: Unfit[];
  /** While there are conflicts: the version that the edits began from, and the one that is stored now. `project` is ours. */
  clash?: { base: Project; stored: Project };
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

export interface Review {
  view?: string;
  /** IDs of changes left out of the next commit. */
  unchecked: string[];
}

/** For a component that gives the screens below it another `update`. */
export const Ctx = createContext<Store | null>(null);
const CUT_OFF = 'This tab is cut off, so nothing more can be changed in it. See the top of the page.';

/** An address from the host, with only what this version knows. */
const routeOf = ({ screen, param, target }: PageAddress): Route => ({ ...parseHash(href(screen as ScreenId, param, target)), param });

/** After a project was opened, until the sums of its records are worked out: the first edit would wait for them. */
const QUIET_MS = 1000;
const inQuiet = (goOn: () => void) => { if (typeof requestIdleCallback === 'function') requestIdleCallback(goOn); else setTimeout(goOn); };

const addressOf = (r: Route) => href(r.screen, r.param, r.target);

/** The text box being typed in, so a run of keystrokes in one box is a single undo step. */
function typingIn(): Element | null {
  const el = typeof document === 'undefined' ? null : document.activeElement;
  if (!el) return null;
  const text = el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'file', 'button', 'range'].includes((el as HTMLInputElement).type));
  return text ? el : null;
}

export function ProjectProvider({ children, initial }: { children: ReactNode; initial?: Project }) {
  const link = initial ? undefined : host();
  // The ref is the truth; the state only makes React draw it. Work with side effects, such as posting a save, reads and
  // writes the ref, so nothing is ever sent from inside a state updater.
  const now = useRef<State | undefined>(undefined);
  const [over] = useState(() => (link ? new HandOver((m) => link.postMessage(m)) : undefined));
  // Without the extension there is nothing to load, so the preview starts from the sample.
  if (now.current === undefined && (initial || !link)) now.current = copy.fresh(initial ?? exampleProject(), { session: 0, base: '' });
  const [state, draw] = useState<State | undefined>(now.current);
  // Before any screen below is drawn, so that all of them see the bus types of the project they show.
  setBusTypes(state?.working.busTypes);
  const [error, setError] = useState<string>();
  const [{ notice, see }, setSaid] = useState<Said>({});
  const setNotice = useCallback((text?: string) => setSaid((s) => say(s, text)), []);
  /** The ref is the truth here as well: `edit` and `settle` go by it at once. */
  const about = useRef<Source>({ stored: false, preview: !link });
  const [source, drawSource] = useState(about.current);
  const setSource = useCallback((next: Source) => { about.current = next; drawSource(next); }, []);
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
  /** Questions to the server that wait for an answer. */
  const [questions] = useState(() => new Questions());
  const put = useCallback((next: State) => {
    if (next.working !== now.current?.working) NUMBERS.use(() => presentIds(next.working));
    exportsWait(!!next.unchecked);
    now.current = next;
    draw(next);
  }, []);

  const carryOut = useCallback((e: Effect) => {
    if (e.do === 'say') setSaid((s) => say(s, e.text));
    else if (e.do === 'sayStored') setSaid((s) => sayStored(s, e.lines, e.see));
    else if (e.do === 'sayChanged') setSaid((s) => sayChanged(s, e.text));
    else if (e.do === 'sayNotDone') setSaid((s) => sayNotDone(s, e.text));
    else if (e.do === 'savedAs') savedAs(e.stored, e.from);
    else if (e.do === 'answer') e.done(e.how);
    else {
      const { done, why, inBar } = e;
      const shown = done(why === undefined ? { ok: true } : { ok: false, why });
      if (why !== undefined && (inBar === 'always' || (inBar === 'if not shown' && shown === false))) setSaid((s) => sayNotDone(s, why));
    }
  }, []);
  /** Goes on to the next state, and does what is to be done about it. */
  const go = useCallback(({ state: next, effects, then }: Step) => {
    put(next);
    effects.forEach(carryOut);
    // What was done may have changed something already.
    if (then) go(copy.arrived(now.current!, then, about.current));
  }, [put, carryOut]);

  /** Another project, or the same one opened again, takes the place of what is on screen. */
  const begin = useCallback((m: Extract<ToWebview, { type: 'project' }>, loaded: Project) => {
    const s = now.current;
    copy.abandoned(s).forEach(carryOut);
    // An edit is told of once it is drawn, and this one may never be. The host knows whether it was asked about.
    // Whole: it cannot be asked for once this project is left.
    if (s && copy.isUnsaved(s)) over?.send({ type: 'draft', session: s.session, version: s.version, base: s.base, asks: s.unasked }, s.working);
    questions.giveUp('The project was opened again before the answer came.');
    keepRequirementFiles(undefined);
    resetBlockFiles(m.session);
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
    go(copy.open(loaded, { session: m.session, base: m.revision }, m.unchecked));
    if (link) setTimeout(() => sumsAhead(toSend(loaded), inQuiet), QUIET_MS);
  }, [link, over, go, carryOut, questions]);

  /** What the host says, of anything but a project that is open. Gives false for what is about one. */
  const heardAnyway = useCallback((m: ToWebview): boolean => {
    const s = now.current;
    if (m.type === 'error') setError(m.message);
    else if (m.type === 'requirementFiles') keepRequirementFiles(m.read);
    else if (m.type === 'blocksCompared') heardCompared(m.compared);
    else if (m.type === 'blocksSaid') heardSaid(m);
    else if (m.type === 'user') setSource({ ...about.current, user: m.user });
    else if (m.type === 'navigate') {
      const to = routeOf(m);
      navigate(to.screen, to.param, to.target);
    } else if (m.type === 'action') {
      if (s && about.current.readOnly) setNotice(about.current.readOnly);
      else if (s) ask(m, s.working, setNotice);
    } else return false;
    return true;
  }, [setNotice, setSource]);

  const hearOf = useCallback((m: ToWebview) => {
    const s = now.current;
    if (m.type === 'project') {
      // Late, and about another opening.
      if (s && (m.session < s.session || (m.reason === 'external' && m.session !== s.session))) return;
      const got = m.set !== undefined ? s && fromHost(copy.versionsHeld(s), m.set, m.lastChanged) : m.project && received(m.project);
      // Nothing is used of a set that does not fit. The same comes once more, whole.
      if (m.set !== undefined && !got) return link!.postMessage({ type: 'wanted', session: m.session });
      setError(undefined);
      // Nothing stored yet: start empty. Files that are damaged or incomplete never get here; the host reports them instead.
      const loaded = got ? named(got) : emptyProject();
      setSource(cameFrom(m, got !== undefined));
      if (!s || m.reason === 'load') return begin(m, loaded);
      // The page that was left, which what was shown before the check did not have. Not when somebody has moved since.
      if (m.place && s.unchecked && !copy.isBusy(s) && began.current === addressOf(currentRoute())) beginAt(routeOf(m.place));
      const disk = { disk: loaded, revision: m.revision };
      return go(m.again ? copy.sentAgain(s, disk, about.current) : copy.arrived(s, disk, about.current));
    }
    // Everything else is about one opening, and counts for no other.
    if (!s || !('session' in m) || m.type === 'blocksSaid' || m.session !== s.session) return;
    if (m.type === 'saved' || m.type === 'savedAs') heardSaved();
    if (m.type === 'checked') {
      setSource({ ...about.current, unchecked: undefined });
      put(copy.checked(s));
    } else if (m.type === 'access') {
      const was = about.current.readOnly;
      setSource(withRights(about.current, m));
      // What was said about an edit that was refused no longer holds. Other notices do.
      if (!m.readOnly) setSaid((x) => unsay(x, was));
    } else if (m.type === 'storage') setSource({ ...about.current, trouble: m.trouble });
    else if (m.type === 'restore') put(copy.restored(s, received(m.project), m.asks));
    else if (m.type === 'asked') put(copy.asked(s, m.texts));
    else if (m.type === 'savedAs') {
      setError(undefined);
      setSource(placedIn(about.current, m));
      place.current = { ...place.current, folder: m.folder };
      placeDrafts(place.current);
      put(copy.placed(s, m.version, named(received(m.project)), m.revision));
    } else if (m.type === 'signalDraft') {
      const failed = restoreDrafts(m.text, s.working, place.current);
      if (!failed.length) return;
      setNotice(failed.map((x) => `The ${x} you were adding when the workbench was closed could not be read, so it was not put back.`).join(' '));
      link?.postMessage({ type: 'signalDraft' });
    } else if (m.type === 'answer') questions.answered(m.id, m.answer, m.why);
    else if (m.type === 'governed') {
      const next = copy.acted(s, m.id, m.stored && { disk: named(received(m.stored.project)), revision: m.stored.revision }, m.why, about.current);
      if (next) go(next);
    } else if (m.type === 'saved' && m.alone) {
      const next = copy.confirmedAlone(s, m.version, { ...m.alone, project: named(received(m.alone.project)) }, { ...m, stored: m.stored && named(received(m.stored)), onTop: undefined });
      if (!next) return;
      over?.heard(m.session, m.no);
      go(next);
    } else if (m.type === 'wanted' || !copy.isAwaited(s, m.version)) return;
    else if (m.type === 'saved') {
      const all = m.onTop && putTogether(s.saving!.project, m.onTop, m.lastChanged);
      // Nothing is used of what does not fit. The answer comes once more, whole, and the save waits for it.
      if (m.onTop && !all) return link!.postMessage({ type: 'wanted', session: s.session, version: m.version });
      setSource({ ...about.current, stored: true });
      over?.heard(m.session, m.no);
      go(copy.confirmed(s, { ...m, stored: m.stored && named(received(m.stored)), onTop: m.onTop && { ...m.onTop, project: named(all!) } }, about.current));
    } else if (m.type === 'saveFailed') go(copy.failed(s, m.message, m.unsure, about.current));
    else {
      const got = m.set !== undefined ? fromHost(copy.versionsHeld(s), m.set, m.lastChanged) : m.project && received(m.project);
      // As above. The save waits for the whole.
      if (m.set !== undefined && !got) return link!.postMessage({ type: 'wanted', session: s.session, version: m.version });
      go(got ? copy.overtaken(s, { disk: named(got), revision: m.revision }, about.current, m.why) : copy.gone(s, m.revision));
    }
  }, [link, put, go, begin, setNotice, setSource, questions]);

  /** A project whose unsaved edits are still on their way, and what else was said of it. It is shown with them. */
  const coming = useRef<ToWebview[]>([]);
  const hear = useCallback((m: ToWebview) => {
    if (heardAnyway(m)) return;
    const [first] = coming.current;
    if (m.type === 'project' && m.reason === 'load') {
      coming.current = m.restoring ? [m] : [];
      if (m.restoring) return;
    } else if (first && 'session' in m && 'session' in first && m.session === first.session) {
      coming.current.push(m);
      if (m.type !== 'restore') return;
      const all = coming.current;
      coming.current = [];
      return all.forEach(hearOf);
    }
    hearOf(m);
  }, [heardAnyway, hearOf]);

  useEffect(() => {
    if (!link) return;
    const { give, stop: letGo } = afterPress<ToWebview>(hear);
    const stop = onHostMessage((m) => {
      if (m.type !== 'wanted') return give(m);
      // At once, also while a button is pressed: nothing on screen changes with it.
      const s = now.current;
      if (s) over?.wanted(m.of, m.session, m.version, { ...s, working: copy.isUnsaved(s) ? s.working : undefined }, copy.isAwaited(s, m.version));
    });
    link.postMessage({ type: 'ready', sets: true });
    return () => { stop(); letGo(); };
  }, [link, over, hear]);

  useEffect(() => run && watchHost(run, () => {
    isCut.current = true;
    const s = now.current;
    questions.giveUp(CUT_OFF);
    setCut({ saving: !!s?.saving, act: s?.saving?.settling?.act });
    if (s) go(copy.cutOff(s));
  }), [run, go, questions]);

  useTellHost(link, over, state, source.stored);

  const take = useCallback((change: (p: Project) => Project, refused?: (why: string) => void): boolean => {
    const typed = typingIn();
    const sameBox = typed !== null && typed === lastTyped.current;
    lastTyped.current = typed;
    const s = now.current;
    if (isCut.current) { refused?.(CUT_OFF); return false; }
    if (!s) { refused?.('No project is open, so nothing was changed.'); return false; }
    const how = copy.edit(s, change, about.current, sameBox);
    if ('refused' in how) { setNotice(how.refused); refused?.(how.refused); return false; }
    if (how.state !== s) put(how.state);
    return true;
  }, [put, setNotice]);
  const update = useCallback((change: (p: Project) => Project) => take(change), [take]);
  const newStep = useCallback(() => { lastTyped.current = null; }, []);

  const current = useCallback(() => now.current!.working, []);

  const undo = useCallback(() => {
    lastTyped.current = null;
    const s = now.current;
    const how = s && !isCut.current ? copy.undo(s, about.current) : undefined;
    if (!how) return;
    if ('refused' in how) setNotice(how.refused);
    else go(how);
  }, [go, setNotice]);

  const discard = useCallback(() => {
    lastTyped.current = null;
    const next = now.current && !isCut.current ? copy.discard(now.current) : undefined;
    if (next) go(next);
  }, [go]);

  const keepPlace = useCallback((page: PageAddress) => { if (now.current) link?.postMessage({ type: 'place', session: now.current.session, page }); }, [link]);
  const chooseFolder = useCallback(() => link?.postMessage({ type: 'chooseFolder' }), [link]);

  const setName = useCallback((name?: string) => {
    if (link) link.postMessage({ type: 'name', ...(name === undefined ? {} : { name: cleanName(name) }) });
    else setSource({ ...about.current, user: name === undefined ? undefined : cleanName(name) });
  }, [link, setSource]);

  const save = useCallback(() => {
    lastTyped.current = null;
    const s = now.current;
    const next = s && !isCut.current ? copy.startSave(s, about.current) : undefined;
    if (!s || !next) return;
    const first = next.saving && copy.askFirst(s);
    if (first) return go(first);
    setNotice(undefined);
    if (next.saving && !link) {
      const stored = copy.storedInPage(s, s.working, about.current.user, new Date().toISOString());
      savedAs(stored.saved, s.working);
      return put(stored);
    }
    put(next);
    if (next.saving) over!.send({ type: 'save', session: s.session, version: s.version, base: s.base }, s.working, about.current.stored ? s.saved : undefined);
  }, [link, over, put, go, setNotice]);

  const settle = useCallback((asked: Settling) => {
    lastTyped.current = null;
    const { act, done } = asked;
    const s = now.current;
    const stop = (why: string) => done({ ok: false, why: `${NOT_DONE[act]} ${why}` });
    if (isCut.current) return stop(CUT_OFF);
    if (!s) return stop('No project is open.');
    const how = copy.startSettling(s, asked, offlineWhy(about.current), about.current);
    if (how.refused !== undefined) {
      if (how.state) put(how.state);
      return stop(how.refused);
    }
    setNotice(undefined);
    if (!link) {
      const stored = { ...copy.storedInPage(s, how.made, about.current.user, new Date().toISOString()), version: s.version + 1 };
      put(stored);
      return done({ ok: true, project: stored.saved });
    }
    put(how.state);
    over!.send({ type: 'save', session: s.session, version: s.version, base: s.base, act }, how.made, about.current.stored ? s.saved : undefined);
  }, [link, over, put, setNotice]);

  const govern = useCallback<Store['govern']>((act, done) => {
    const s = now.current;
    const stop = (why: string) => done({ ok: false, why });
    if (isCut.current) return stop(CUT_OFF);
    if (!s || !link || !about.current.governed) return stop('This project is not governed.');
    const why = copy.actBlocked(s);
    if (why) return stop(why);
    const id = questions.number();
    setNotice(undefined);
    put({ ...s, governing: { id, done } });
    link.postMessage({ type: 'govern', session: s.session, id, base: s.base, act });
  }, [link, put, setNotice, questions]);

  const inquire = useCallback<Store['inquire']>(async (question) => {
    const s = now.current;
    if (isCut.current || !s || !link || !about.current.governed) throw new Error(isCut.current ? CUT_OFF : 'This project is not governed.');
    return questions.ask((id) => link.postMessage({ type: 'question', session: s.session, id, question }));
  }, [link, questions]);

  const resolve = useCallback((choices: Record<string, 'local' | 'disk'>) => {
    const next = now.current && !isCut.current ? copy.resolved(now.current, choices) : undefined;
    if (!next) return;
    lastTyped.current = null;
    go(next);
  }, [go]);

  const store = useMemo<Store | null>(
    () => (state ? {
      project: state.working, saved: state.saved, source, session: state.session, update, take, settle, govern, inquire, current, newStep, undo, save, setName, discard, keepPlace, chooseFolder, notice, see, resolve, review, setReview, opening, analyst,
      dirty: copy.isDirty(state), edits: state.past.length, saving: copy.isBusy(state), failed: state.failed,
      conflicts: copy.clashes(state), blocked: !!state.conflict, clash: state.conflict && { base: state.saved, stored: state.conflict.disk }, unasked: state.unasked,
    } : null),
    [state, source, update, take, settle, govern, inquire, current, newStep, undo, save, setName, discard, keepPlace, chooseFolder, notice, see, resolve, review, opening, analyst],
  );

  // Not before it is needed: it holds the whole of what is not saved.
  const handover = useCallback(() => {
    const s = now.current;
    return s ? handoverLink(run!.run, { ...s, folder: source.folder, stored: source.stored }) : `command:icdWorkbench.takeOver`;
  }, [run, source.folder, source.stored]);
  const cutOff = cut && <CutOff link={handover} edits={state?.past.length ?? 0} unsaved={!!state && copy.isDirty(state)} saving={cut.saving} act={cut.act} />;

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
