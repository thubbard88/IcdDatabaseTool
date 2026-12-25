// @vitest-environment node
import { asRead } from '../src/storage/records';
import { describe, expect, it } from 'vitest';
import { objectIndex } from '../src/webview/lib/objectIndex';
import { named, settled, stored } from '../src/storage/names';
import { designOf } from '../src/storage/migrate';
import { calledInIds } from '../src/storage/requirementCodes';
import { baselineProject, candidateOf, release } from '../src/webview/lib/baselines';
import { addBus, removeBus } from '../src/webview/lib/busEdit';
import { commitChanges, designAt, discardChanges, pendingChanges, pendingItems } from '../src/webview/lib/changes';
import { historyProblems, identityOf, mergeProjects } from '../src/webview/lib/commits';
import { addDevice, removeDevice } from '../src/webview/lib/deviceEdit';
import { changeId } from '../src/webview/lib/diff';
import { fixProblem, fixRequirementIds, formerIds, idCsv, idRows, versionsBefore } from '../src/webview/lib/requirementIds';
import { formulaFor, projectRequirements, repeatedIds, requirementsCsv, signalRequirements, type SignalRequirement } from '../src/webview/lib/requirements';
import { sendersOf } from '../src/webview/lib/connections';
import { list, messageById, publishersOf } from '../src/webview/lib/routing';
import { rename } from '../src/webview/lib/rename';
import { checksum } from '../src/webview/lib/sha256';
import { keepRemoved } from '../src/webview/lib/usedIds';
import { emptyProject } from '../src/webview/model/empty';
import { exampleProject, sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { largeProject } from './largeProject';
import oldAnswers from './oldRequirementAnswers.json';
import { releasable } from './releaseFixture';
import { edit, random } from './requirementEdits';
import { fromFiles, toFiles } from './present';

const CAS = 'ICD-SIG-0611';
/** The sample with nothing left to commit. */
const clean = (from = sampleProject()): Project => ({ ...from, committed: designOf(stored(from)) });
const commit = (p: Project) => commitChanges(p, pendingChanges(p).map(changeId), { message: 'why', author: 'reviewer', date: '2026-01-02T03:04:05Z' });
const reopen = (p: Project) => named(fromFiles(toFiles(p)));
const idsOf = (p: Project) => projectRequirements(p).map((r) => r.id);
const ofCas = (p: Project) => signalRequirements(p, CAS).map((r) => r.id);
/** Airspeed in a second message as well. */
const twice = (p: Project): Project => ({ ...p, messages: p.messages.map((m) => (m.id === 'ICD-MSG-0143' ? { ...m, signalIds: [...m.signalIds, CAS] } : m)) });

/** What an ID stands for: everything the requirement is about, and whose it is, by permanent IDs. */
const meaning = (p: Project, r: SignalRequirement) => [...r.about, ...(r.about.some((x) => x.includes('ICD-DEV-')) ? [p.devices.find((d) => d.id === r.allocatedTo)?.uid] : [])].join(' ');

describe('requirement IDs made of permanent IDs', () => {
  it('name the signal, message, frame, bus and LRU', () => {
    const ids = ofCas(exampleProject());
    for (const id of ['HLR-0611-M0142-010', 'HLR-0611-020', 'HLR-0611-M0142-080', 'HLR-0611-M0142-090', 'LLR-0611-CAN-A_P0301-F1-010', 'LLR-0611-CAN-A_P0301-F1_FCC-B-010', 'LLR-0611-FCC-A_M0142-020']) expect(ids).toContain(id);
    expect(ids.filter((id) => /^HLR-0611-0[1-9]\d$/.test(id) && /0[189]0$/.test(id))).toEqual([]);
  });

  it('keep their meaning over many random edits, and are given out once', () => {
    let seen = 0;
    for (let seed = 100; seed < 140; seed++) {
      const r = random(seed);
      const meant = new Map<string, string>();
      let p = exampleProject();
      for (let i = 0; i < 60; i++) {
        p = edit(p, r);
        const now = projectRequirements(p);
        expect(repeatedIds(now), `seed ${seed}, edit ${i}`).toEqual([]);
        for (const x of now) {
          const is = meaning(p, x);
          if (meant.has(x.id)) expect(meant.get(x.id), `${x.id}, seed ${seed}, edit ${i}`).toBe(is);
          else meant.set(x.id, is);
        }
      }
      seen += meant.size;
    }
    expect(seen).toBeGreaterThan(5000);
  }, 60_000);

  it('do not lose their meaning in the way they did when numbered by order', () => {
    // The same check, on the old way: it has to be able to fail.
    let moved = 0;
    for (let seed = 100; seed < 110; seed++) {
      const r = random(seed);
      const meant = new Map<string, string>();
      let p = sampleProject();
      for (let i = 0; i < 60; i++) {
        p = edit(p, r);
        for (const x of projectRequirements(p)) { const is = x.about.join(' '); if ((meant.get(x.id) ?? is) !== is) moved++; meant.set(x.id, is); }
      }
    }
    expect(moved).toBeGreaterThan(100);
  }, 60_000);

  it('do not go to a sibling LRU when the messages of the first one go', () => {
    const p = exampleProject();
    const theirs = p.messages.filter((m) => p.roles[m.id]?.['ADC-1'] === 'P');
    expect(theirs.length).toBeGreaterThan(1);
    const next = (id: string) => id.replace(/(MSG|PHY)-0/, '$1-9');
    const base = addDevice(p, 'ADC-2', 'Second air data computer');
    const mine = new Set(theirs.map((m) => m.id));
    const both = settled({
      ...base,
      devices: base.devices.map((d) => (d.id === 'ADC-2' ? { ...d, ports: base.devices.find((x) => x.id === 'ADC-1')!.ports.filter((x) => x.bus.startsWith('CAN')) } : d)),
      messages: [...base.messages, ...theirs.map((m) => ({ ...m, id: next(m.id), name: `${m.name}_2` }))],
      realizations: [...base.realizations, ...base.realizations.filter((r) => mine.has(r.messageId) && r.bus.startsWith('CAN')).map((r) => ({ ...r, id: next(r.id), messageId: next(r.messageId), frames: r.frames.map((f) => ({ ...f, id: next(f.id) })), ...(r.channels ? { channels: r.channels.map((c) => ({ ...c, id: next(c.id) })) } : {}) }))],
      roles: { ...base.roles, ...Object.fromEntries(theirs.map((m) => [next(m.id), Object.fromEntries(Object.entries(base.roles[m.id]).map(([d, role]) => [d === 'ADC-1' ? 'ADC-2' : d, role]))])) },
    });
    const left = keepRemoved(both, { ...both, messages: both.messages.filter((m) => !mine.has(m.id)), realizations: both.realizations.filter((r) => !mine.has(r.messageId)), roles: Object.fromEntries(Object.entries(both.roles).filter(([m]) => !mine.has(m))) });
    /** IDs that say something about another message or LRU than they did. */
    const moved = (a: Project, b: Project) => {
      const was = new Map(projectRequirements(a).map((r) => [r.id, r]));
      return projectRequirements(b).filter((r) => was.has(r.id) && !was.get(r.id)!.about.some((x) => r.about.includes(x))).map((r) => r.id);
    };
    const old = (q: Project): Project => { const { requirementIds: _new, ...rest } = q; return rest; };
    expect(moved(old(p), old(left)).length).toBeGreaterThan(10);
    expect([moved(p, both), moved(both, left), moved(p, left)]).toEqual([[], [], []]);
    // One more source adds requirements. None of those that were there goes, or changes its ID.
    expect(idsOf(both)).toEqual(expect.arrayContaining(idsOf(p)));
    const fromBoth = signalRequirements(both, CAS).filter((r) => /_M\d+-020$|-0[89]0$/.test(r.id) && (r.level === 'HLR' || r.allocatedTo === 'FCC-A')).map((r) => r.id);
    expect(fromBoth).toEqual(['HLR-0611-M0142-080', 'HLR-0611-M9142-080', 'HLR-0611-M0142-090', 'HLR-0611-M9142-090', 'LLR-0611-FCC-A_M0142-020', 'LLR-0611-FCC-A_M9142-020'].sort((a, b) => fromBoth.indexOf(a) - fromBoth.indexOf(b)));
  });

  it('tell records with four and with six digits apart, use the digits as they are, and sort by number', () => {
    const p = exampleProject();
    const six = (id: string) => id.replace('MSG-0143', 'MSG-014200').replace('PHY-0303', 'PHY-030100');
    const q = JSON.parse(six(JSON.stringify(twice(p)))) as Project;
    const s = { ...q, signals: [...q.signals, { ...q.signals[0], id: 'ICD-SIG-061100', name: '[Six]' }], messages: q.messages.map((m) => (m.id === 'ICD-MSG-014200' ? { ...m, signalIds: [...m.signalIds, 'ICD-SIG-061100'] } : m)) };
    const all = projectRequirements(s);
    expect(repeatedIds(all)).toEqual([]);
    expect(all.map((r) => r.id)).toEqual(expect.arrayContaining(['HLR-0611-M0142-010', 'HLR-0611-M014200-010', 'HLR-061100-M014200-010', 'HLR-061100-020']));
    const provisions = signalRequirements(s, CAS).map((r) => r.id).filter((id) => /-M\d+-080/.test(id));
    expect(provisions).toEqual(['HLR-0611-M0142-080', 'HLR-0611-M014200-080']);
    const signals = all.map((r) => r.signalId);
    expect(signals.lastIndexOf(CAS)).toBeLessThan(signals.indexOf('ICD-SIG-061100'));
  });

  it('write a record ID of another form whole, so that it is taken for no other', () => {
    const p = exampleProject();
    const odd = JSON.parse(JSON.stringify(p).replaceAll('ICD-MSG-0143', 'my (msg)_1').replaceAll('ICD-SIG-0613', '0611')) as Project;
    const ids = idsOf(odd);
    expect(ids).toContain('HLR-(0611)-020');
    expect(ids.some((id) => id.includes('-M(my%20%28msg%29_1)-010'))).toBe(true);
    expect(repeatedIds(projectRequirements(odd))).toEqual([]);
  });

  it('name every requirement by a formula that the screen lists', () => {
    for (const r of projectRequirements(twice(exampleProject()))) expect(formulaFor(r), `${r.id}: ${r.text}`).toBeDefined();
  });

  it('name the message in the text only where there are several', () => {
    const text = (p: Project, id: string) => signalRequirements(p, CAS).find((r) => r.id === id)!.text;
    expect(text(exampleProject(), 'HLR-0611-M0142-080')).toBe(text(sampleProject(), 'HLR-0611-080'));
    expect(text(twice(exampleProject()), 'HLR-0611-M0143-080')).toContain('in logical message');
  });
});

describe('what IDs call a device or a bus', () => {
  const codeOf = (p: Project, id: string) => calledInIds(p, p.devices.find((d) => d.id === id)!);
  it('is never given to another one, whether the first was committed or not, also through a save', () => {
    const made = settled(addDevice(clean(exampleProject()), 'FCC-C', 'x'));
    expect(codeOf(made, 'FCC-C')).toBe('FCC-C');
    expect(codeOf(settled(addDevice(removeDevice(made, 'FCC-C'), 'fcc_c', 'y')), 'fcc_c').toUpperCase()).toBe('FCC-C-2');
    const gone = reopen(commit(removeDevice(commit(made), 'FCC-C')));
    expect(codeOf(settled(addDevice(gone, 'FCC-C', 'y')), 'FCC-C')).toBe('FCC-C-2');
    const renamed = rename(made, 'devices', 'FCC-C', 'FCC-D');
    expect([codeOf(renamed, 'FCC-D'), codeOf(settled(addDevice(renamed, 'FCC-C', 'y')), 'FCC-C')]).toEqual(['FCC-C', 'FCC-C-2']);
    const bus = settled(addBus(removeBus(settled(addBus(exampleProject(), 'CAN-Z', 'CAN')), 'CAN-Z'), 'CAN_Z', 'CAN'));
    expect(calledInIds(bus, bus.buses.find((b) => b.name === 'CAN_Z')!)).toBe('CAN-Z-2');
  });

  it('stays as it was in a project that has not changed', () => {
    const p = settled(addDevice(removeDevice(settled(addDevice(sampleProject(), 'FCC-C', 'x')), 'FCC-C'), 'FCC-C', 'y'));
    expect(stored(p).devices.find((d) => d.name === 'FCC-C')!.code).toBe('FCC-C');
    expect(Object.keys(p.removedIds ?? {}).filter((k) => k.startsWith('code/'))).toEqual([]);
  });

  it('is settled once for those that cannot be told apart, and kept when the first one goes', () => {
    // A name without a letter or digit can only come from an older file.
    const odd = addDevice(addDevice(sampleProject(), 'FCC_A', 'x'), 'ODD', 'y');
    const p = fixRequirementIds(clean({ ...odd, devices: odd.devices.map((d) => (d.id === 'ODD' ? { ...d, id: '---', code: '---' } : d)) }));
    expect([codeOf(p, 'FCC-A'), codeOf(p, 'FCC_A'), codeOf(p, '---')]).toEqual(['FCC-A', 'FCC-A-2', 'LRU']);
    expect(codeOf(keepRemoved(p, { ...p, devices: p.devices.filter((d) => d.id !== 'FCC-A') }), 'FCC_A')).toBe('FCC-A-2');
    expect(codeOf(settled(addDevice(p, 'FCC-A-2', 'z')), 'FCC-A-2')).toBe('FCC-A-2-2');
  });

  it('goes to the one stored first when two people add devices with the same code', () => {
    const base = clean(exampleProject());
    const [mine, theirs] = [commit(settled(addDevice(base, 'FCC_C', 'mine'))), commit(settled(addDevice(base, 'FCC-C', 'theirs')))];
    const { merged, conflicts, notes } = mergeProjects(base, mine, theirs);
    const p = named(merged);
    expect(conflicts).toEqual([]);
    expect([codeOf(p, 'FCC-C'), codeOf(p, 'FCC_C')]).toEqual(['FCC-C', 'FCC-C-2']);
    expect(notes.join(' ')).toContain('Requirement IDs call FCC_C FCC-C-2 from now on');
    expect(historyProblems(p)).toEqual([]);
  });
});

describe('a project with IDs numbered by order', () => {
  /** As it was until 0.0.24: what a frame asks of its senders was asked of everyone who publishes the message, on whatever bus. */
  const ofAllPublishers = (p: Project, r: SignalRequirement): SignalRequirement => {
    const on = r.of && p.realizations.find((x) => x.id === r.of!.realization);
    const [senders, all] = on ? [sendersOf(p, on), publishersOf(p, messageById(p, on.messageId)!)] : [[], []];
    // An analog output was always asked of the LRU that has it.
    if (on?.channels || !senders.length || senders.length === all.length || r.allocatedTo !== list(senders)) return r;
    asked += 1;
    return { ...r, allocatedTo: list(all), text: r.text.replace(senders.length > 1 ? `Each of ${list(senders)}` : senders[0], `Each of ${list(all)}`) };
  };
  let asked = 0;
  it('gives the same IDs, links, texts and files as version 0.0.21 did, over many random edits, but for who has to send a frame', () => {
    const now: string[] = [];
    for (let seed = 0; seed < 25; seed++) {
      const r = random(seed);
      let p = sampleProject();
      for (let i = 0; i < 40; i++) {
        p = edit(p, r, true);
        if (i % 10 === 9) now.push(checksum(requirementsCsv(p, projectRequirements(p).map((x) => ofAllPublishers(p, x)))).slice(0, 16));
      }
    }
    expect(now).toEqual(oldAnswers);
    expect(asked).toBe(31);
  });

  it('is not changed by opening it', () => {
    expect(reopen(sampleProject())).toEqual(sampleProject());
    expect(toFiles(sampleProject())['project.json']).not.toContain('requirementIds');
  });

  it('changes only when everything is committed, in one step, and says so on Changes', () => {
    const pending = sampleProject();
    expect(fixProblem(pending)).toMatch(/Commit or discard first/);
    expect(fixRequirementIds(pending)).toBe(pending);
    const p = clean();
    const next = fixRequirementIds(p);
    expect(next.requirementIds).toEqual({ scheme: 2, from: identityOf(p.history[0]) });
    expect({ ...next, requirementIds: undefined, commitDraft: '' }).toEqual({ ...p, requirementIds: undefined, commitDraft: '' });
    const items = pendingItems(next);
    expect(items.map((i) => i.name)).toEqual(['How requirement IDs are made']);
    const back = discardChanges(next, pendingChanges(next).map(changeId));
    expect('requirementIds' in back).toBe(false);
    expect(idsOf(back)).toEqual(idsOf(p));
    expect(fixRequirementIds(next)).toBe(next);
  });

  it('gives a device that was just made the code it was committed with', () => {
    const next = fixRequirementIds(commit(settled(addDevice(clean(), 'FCC-C', 'x'))));
    expect(pendingItems(next).map((i) => i.name)).toEqual(['How requirement IDs are made']);
    expect(calledInIds(next, next.devices.find((d) => d.id === 'FCC-C')!)).toBe('FCC-C');
  });

  it('gives every old ID a row, and no old ID to another requirement', () => {
    const p = clean(twice(sampleProject()));
    const next = fixRequirementIds(p);
    const old = new Map(projectRequirements(p).map((r) => [r.id, r]));
    const rows = idRows(p);
    expect(new Set(rows.map((r) => r.was).filter(Boolean))).toEqual(new Set(old.keys()));
    expect(new Set(rows.map((r) => r.now).filter(Boolean))).toEqual(new Set(idsOf(next)));
    expect(rows.filter((r) => r.change === 'Not generated any more')).toEqual([]);
    for (const r of projectRequirements(next)) if (old.has(r.id)) expect(old.get(r.id)!.about).toEqual(r.about);
    expect(rows.filter((r) => r.was === 'HLR-0611-011').map((r) => [r.now, r.change])).toEqual([['HLR-0611-M0143-010', 'New ID']]);
    expect(rows.filter((r) => r.was === 'HLR-0611-080').map((r) => [r.now, r.change])).toEqual([['HLR-0611-M0142-080', 'Split, one for each message'], ['HLR-0611-M0143-080', 'Split, one for each message']]);
    expect(idCsv(p, rows).split('\n')[0]).toBe('old_id,new_id,change,old_id_used,signal_id,signal,allocated_to,requirement');
    // The same table again after the change, a commit and a save.
    expect(idRows(reopen(commit(next))).map((r) => [r.was, r.now])).toEqual(rows.map((r) => [r.was, r.now]));
  });

  it('gives no old ID a new meaning after the change, over many random edits', () => {
    for (let seed = 200; seed < 212; seed++) {
      const r = random(seed);
      let p = sampleProject();
      for (let i = 0; i < 25; i++) p = edit(p, r);
      p = clean(p);
      const old = new Map(projectRequirements(p).map((x) => [x.id, x.about]));
      p = fixRequirementIds(p);
      for (let i = 0; i < 25; i++) {
        for (const x of projectRequirements(p)) if (old.has(x.id)) expect(old.get(x.id), `${x.id}, seed ${seed}`).toEqual(x.about);
        p = edit(p, r);
      }
    }
  }, 60_000);

  it('still finds a requirement by its old ID, once messages have come and gone', () => {
    const p = commit(fixRequirementIds(clean(twice(sampleProject()))));
    const later = reopen(commit({ ...p, messages: p.messages.filter((m) => m.id !== 'ICD-MSG-0142').reverse(), realizations: p.realizations.filter((r) => r.messageId !== 'ICD-MSG-0142') }));
    const named = (id: string) => formerIds(later, CAS).filter((f) => f.was === id).map((f) => f.now.map((r) => r.id));
    expect(named('HLR-0611-011')).toEqual([['HLR-0611-M0143-010']]);
    // It was message 0142, and is not the one that is left.
    expect(named('HLR-0611-010')).toEqual([[]]);
    const found = objectIndex(p).search('HLR-0611-011').shown[0];
    expect(found).toMatchObject({ name: 'HLR-0611-M0143-010', place: { screen: 'requirements', target: { requirement: 'HLR-0611-M0143-010' } } });
    expect(found.parent).toMatch(/^Was HLR-0611-011 until r\d+/);
    expect((objectIndex(p).get(found.key) as { id: string }).id).toBe('HLR-0611-M0143-010');
    expect(objectIndex(later).search('HLR-0611-010').shown[0].parent).toContain('not generated any more');
    // By a new ID there is nothing to say about old ones.
    expect(objectIndex(p).search('HLR-0611-M0143-010').shown[0].parent).not.toMatch(/^Was/);
  });

  it('finds the old IDs of a project that never had a commit', () => {
    const p = fixRequirementIds({ ...clean(), history: [], baselines: [] });
    expect(formerIds(commit(p), CAS).some((f) => f.was === 'HLR-0611-010' && f.now[0].id === 'HLR-0611-M0142-010')).toBe(true);
  });
});

describe('released baselines and earlier commits', () => {
  const released = (p: Project, label: string): Project => {
    const { project, error } = release({ ...p, approvals: [] }, candidateOf(p), label, 'reviewer', '2026-01-03T03:04:05Z');
    expect(error).toBeUndefined();
    return project;
  };
  const inBaseline = (p: Project, label: string) => baselineProject(p, p.baselines.find((b) => b.label === label)!)!;
  it('keep their IDs byte for byte, and are matched with the new ones by meaning', () => {
    const p = releasable();
    const first = released(p, '9.1');
    const csv = (q: Project) => { const b = inBaseline(q, '9.1'); return requirementsCsv(b, projectRequirements(b)); };
    const before = csv(first);
    const next = reopen(commit(fixRequirementIds(first)));
    expect(next.baselines).toEqual(first.baselines);
    expect(csv(next)).toBe(before);
    expect(before).toContain('HLR-0611-010');
    expect(designAt(next, identityOf(p.history[0]))!.requirementIds).toBeUndefined();
    // Nothing seems removed and added.
    const old = projectRequirements(inBaseline(next, '9.1'));
    const now = new Set(projectRequirements(next).flatMap((r) => r.about));
    expect(old.filter((r) => !r.about.some((x) => now.has(x)))).toEqual([]);
    expect(versionsBefore(next).map((b) => b.when)).toContain('in baseline 9.1');
    // A release after the change has the new IDs, and keeps them.
    expect(projectRequirements(inBaseline(released(next, '9.2'), '9.2')).map((r) => r.id)).toContain('HLR-0611-M0142-010');
  });

  it('say so when a baseline used an old ID for something else', () => {
    const only143 = twice(releasable());
    const early = clean({ ...only143, messages: only143.messages.map((m) => (m.id === 'ICD-MSG-0142' ? { ...m, signalIds: m.signalIds.filter((s) => s !== CAS) } : m)) });
    const p = released(early, '9.1');
    const both = commit({ ...p, messages: p.messages.map((m) => (m.id === 'ICD-MSG-0142' ? { ...m, signalIds: [...m.signalIds, CAS] } : m)) });
    expect(idRows(both).filter((r) => r.was === 'HLR-0611-010').map((r) => [r.now, r.when.replace(/r\d+/, 'r')])).toEqual([['HLR-0611-M0142-010', 'until r'], ['HLR-0611-M0143-010', 'in baseline 9.1']]);
  });
});

describe('storage of the way IDs are made', () => {
  it('is in every new project from the start, in the present format', () => {
    expect([emptyProject().requirementIds, exampleProject().requirementIds, exampleProject().committed.requirementIds]).toEqual(Array(3).fill({ scheme: 2 }));
    expect(versionsBefore(exampleProject()).map((b) => b.when).filter((x) => !x.startsWith('in baseline'))).toEqual([]);
    expect(JSON.parse(toFiles(exampleProject())['project.json'])).toMatchObject({ formatVersion: 4, requirementIds: { scheme: 2 } });
    expect(reopen(exampleProject())).toEqual(exampleProject());
  });

  it('refuses a way that this version does not know, instead of giving out wrong IDs', () => {
    expect(() => fromFiles(toFiles({ ...exampleProject(), requirementIds: { scheme: 3 } }))).toThrow(/requirementIds scheme.*only way/);
  });
});

describe('a commit made with version 0.0.21 after the change', () => {
  it('is not taken for a lost record', () => {
    const p = commit(fixRequirementIds(clean()));
    const next = commit({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, description: 'new' })) });
    // It leaves out what it does not know.
    const { requirementIds: _unknown, ...known } = asRead(stored(next).committed);
    const theirs = { ...next, history: next.history.map((h, i) => (i ? h : { ...h, format: 2, design: checksum(known) })) };
    expect(theirs.history[0].design).not.toBe(next.history[0].design);
    expect([historyProblems(next), historyProblems(theirs)]).toEqual([[], []]);
    const other = { ...theirs, history: theirs.history.map((h, i) => (i ? h : { ...h, design: 'x' })) };
    expect(historyProblems(other)).toHaveLength(1);
  });
});

describe('a large project', () => {
  it('does not take longer than with the old IDs', () => {
    const old = largeProject(140);
    const time = (p: Project) => { const t = performance.now(); expect(projectRequirements(p).length).toBeGreaterThan(20_000); return performance.now() - t; };
    time({ ...old });
    const [a, b] = [Math.min(time({ ...old }), time({ ...old })), Math.min(time({ ...old, requirementIds: { scheme: 2 } }), time({ ...old, requirementIds: { scheme: 2 } }))];
    expect(b, `${a} ms before`).toBeLessThan(a * 2 + 200);
  }, 60_000);
});
