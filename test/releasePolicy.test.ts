import { describe, expect, it } from 'vitest';
import {
  FILE_KINDS, PRESETS, RULES, effectivePolicy, policyChecksum, presetOf, presetPolicy, readReleasePolicy, stricter,
  type Level, type PresetName, type ReleasePolicy, type Rule,
} from '../src/core/releasePolicy';
import { canonical } from '../src/core/sha256';

const names: PresetName[] = ['development', 'integration', 'controlled'];
const ruleNames = Object.keys(RULES) as Rule[];
const rank: Level[] = ['report', 'settle', 'block'];
const recheck = { version: '0.0.40', sha256: 'ab'.repeat(32) };
const record = (change: Record<string, unknown> = {}): Record<string, unknown> => ({ ...presetPolicy('controlled', 3), ...change });
const own = (rule: Rule, level: Level): ReleasePolicy => {
  const p = presetPolicy('integration', 1);
  return { ...p, preset: 'own', rules: { ...p.rules, [rule]: level } };
};
const refusal = (value: unknown) => readReleasePolicy(value).error;
const unknown = (what: string) => `The release policy has ${what}, which this version does not know.`;

describe('presets', () => {
  it('hold the table of the design', () => {
    const column = (n: PresetName) => ruleNames.map((r) => PRESETS[n].rules[r]).join(' ');
    expect(ruleNames).toEqual(['approvals', 'receivers', 'bindings', 'unassessed', 'estimated', 'open', 'coverage', 'retired', 'warnings']);
    expect(column('development')).toBe('report report report report report report report report report');
    expect(column('integration')).toBe('block settle report block report report settle report report');
    expect(column('controlled')).toBe('block settle settle block block report settle settle settle');
    expect(PRESETS.development.files).toEqual([]);
    expect(PRESETS.integration.files).toEqual(['c-headers', 'cpp-headers']);
    expect(PRESETS.controlled.files).toEqual(['pins', 'requirements', 'latency', 'c-headers', 'cpp-headers']);
  });

  it('are written out in full, as a copy', () => {
    for (const n of names) {
      const p = presetPolicy(n, 2);
      expect(Object.keys(p)).toEqual(['form', 'number', 'preset', 'rules', 'files', 'recheck']);
      expect(readReleasePolicy(p)).toEqual({ policy: p });
      expect(presetOf(p)).toBe(n);
      p.rules.warnings = 'settle';
      p.files.push('wireshark');
    }
    expect(PRESETS.development.rules.warnings).toBe('report');
    expect(PRESETS.development.files).toEqual([]);
  });
});

describe('reading', () => {
  it.each([
    ['the record', record({ estimate: 'block' })],
    ['the rules', record({ rules: { ...PRESETS.controlled.rules, estimate: 'block' } })],
    ['the second check', record({ recheck: { ...recheck, estimate: 1 } })],
  ])('refuses an unknown key in %s by name', (_, value) => {
    expect(refusal(value)).toBe(unknown('"estimate"'));
  });

  it('refuses the key __proto__ too', () => {
    expect(refusal(JSON.parse(JSON.stringify(record()).replace('{', '{"__proto__":1,')))).toBe(unknown('"__proto__"'));
  });

  it.each(ruleNames)('refuses an unknown level of %s', (rule) => {
    expect(refusal(record({ rules: { ...PRESETS.controlled.rules, [rule]: 'warn' } }))).toBe(unknown(`"warn" for "${rule}"`));
  });

  it.each(ruleNames)('takes for %s only the levels it can have', (rule) => {
    for (const level of rank) {
      const error = refusal(own(rule, level));
      if ((RULES[rule] as readonly Level[]).includes(level)) expect(error).toBeUndefined();
      else expect(error).toBe(`The release policy has "${level}" for "${rule}". It can only be ${RULES[rule].map((l) => `"${l}"`).join(' or ')}.`);
    }
  });

  it('has the levels of the design for each rule', () => {
    expect(ruleNames.map((r) => `${r}: ${RULES[r].join(' ')}`)).toEqual([
      'approvals: report block', 'receivers: report settle block', 'bindings: report settle block', 'unassessed: report block',
      'estimated: report block', 'open: report block', 'coverage: report settle', 'retired: report settle', 'warnings: report settle',
    ]);
  });

  it('refuses an unknown preset, kind of file and form by name', () => {
    expect(refusal(record({ preset: 'strict' }))).toBe(unknown('"strict" for "preset"'));
    expect(refusal(record({ files: ['pins', 'gerber'] }))).toBe(unknown('"gerber" for "files"'));
    expect(refusal(record({ form: 2, more: true }))).toBe(unknown('form 2'));
  });

  it('refuses a field that is not written, as there are no defaults', () => {
    for (const key of ['form', 'number', 'preset', 'rules', 'files', 'recheck']) {
      const value = record();
      delete value[key];
      expect(refusal(value)).toBe(`The release policy lacks "${key}".`);
    }
    for (const rule of ruleNames) {
      const rules: Record<string, string> = { ...PRESETS.controlled.rules };
      delete rules[rule];
      expect(refusal(record({ rules }))).toBe(`The release policy lacks "${rule}".`);
    }
    expect(refusal(record({ recheck: { version: '0.0.40' } }))).toBe('The release policy lacks "sha256".');
  });

  it('refuses values of the wrong shape and names the field', () => {
    for (const value of [null, 1, 'controlled', []]) expect(refusal(value)).toBe('The release policy is not a record.');
    for (const number of [0, 1.5, '3']) expect(refusal(record({ number }))).toContain('"number"');
    expect(refusal(record({ rules: [] }))).toContain('"rules"');
    expect(refusal(record({ files: 'pins' }))).toContain('"files"');
    expect(refusal(record({ recheck: false }))).toContain('"recheck"');
    expect(refusal(record({ recheck: { ...recheck, version: '' } }))).toContain('"version"');
    expect(refusal(record({ recheck: { ...recheck, sha256: 'AB' } }))).toContain('"sha256"');
  });

  it.each(names)('refuses the name %s with other values', (name) => {
    const p = presetPolicy(name, 1);
    const changed = { ...p, rules: { ...p.rules, open: 'block' } };
    expect(refusal(changed)).toBe(`The release policy names the preset "${name}" but has other values in "open".`);
    expect(refusal({ ...p, files: [...p.files, 'wireshark'] })).toBe(`The release policy names the preset "${name}" but has other values in "files".`);
    expect(refusal({ ...changed, preset: 'own' })).toBeUndefined();
  });

  it('does not count the second check for the name of a preset', () => {
    expect(readReleasePolicy(record({ recheck })).policy?.recheck).toEqual(recheck);
  });

  it('keeps the kinds of file in one order, without doubles', () => {
    const files = [...PRESETS.controlled.files].reverse().concat('pins');
    expect(readReleasePolicy(record({ files })).policy?.files).toEqual(PRESETS.controlled.files);
    expect(FILE_KINDS).toEqual(['pins', 'requirements', 'latency', 'c-headers', 'cpp-headers', 'c-codecs', 'python-codecs', 'wireshark', 'simulink', 'simulation']);
  });
});

const asked = { approvals: ['Systems', 'Safety'] };

describe('effective policy', () => {
  it('is none without a policy, so that all is as today', () => {
    expect(effectivePolicy(undefined, asked)).toBeUndefined();
    expect(effectivePolicy(undefined, { approvals: ['Safety'], missingApprovals: 'block', selfApproval: false })).toBeUndefined();
  });

  it('has the rules, the files, the names asked for and not the number', () => {
    const e = effectivePolicy(presetPolicy('integration', 7), asked)!;
    expect(e).toEqual({ form: 1, preset: 'integration', ...PRESETS.integration, recheck: null, approvals: ['Systems', 'Safety'], selfApproval: null });
    expect(e).not.toHaveProperty('number');
    expect(effectivePolicy(presetPolicy('integration', 7), { ...asked, selfApproval: false })!.selfApproval).toBe(false);
  });

  it('has a checksum fixed as text', () => {
    const e = effectivePolicy(presetPolicy('controlled', 3), asked)!;
    expect(canonical(e)).toBe('{"approvals":["Systems","Safety"],"files":["pins","requirements","latency","c-headers","cpp-headers"],"form":1,"preset":"controlled",'
      + '"recheck":null,"rules":{"approvals":"block","bindings":"settle","coverage":"settle","estimated":"block","open":"report","receivers":"settle","retired":"settle","unassessed":"block","warnings":"settle"},"selfApproval":null}');
    expect(policyChecksum(e)).toBe('928971ff5fed06cdfbe4009c1779a75c3eb1442251b9dc51ef557aee360bbe26');
    expect(policyChecksum(effectivePolicy(presetPolicy('controlled', 9), asked)!)).toBe(policyChecksum(e));
    expect(policyChecksum(effectivePolicy(presetPolicy('controlled', 3), { approvals: ['Safety', 'Systems'] })!)).not.toBe(policyChecksum(e));
  });

  it('can only be made stricter by a second policy', () => {
    const project = presetPolicy('controlled', 3);
    const alone = effectivePolicy(project, asked)!;
    expect(effectivePolicy(project, asked, presetPolicy('development', 1))).toEqual(alone);
    const more = effectivePolicy(presetPolicy('development', 1), asked, project)!;
    expect(more).toEqual(alone);
  });

  it('takes a given policy where the project has none, and keeps a block on missing approvals', () => {
    const given = presetPolicy('development', 1);
    expect(effectivePolicy(undefined, asked, given)!.preset).toBe('development');
    const blocked = effectivePolicy(undefined, { ...asked, missingApprovals: 'block' }, given)!;
    expect([blocked.rules.approvals, blocked.preset]).toEqual(['block', 'own']);
  });
});

describe('the stricter of two', () => {
  const pairs = ruleNames.flatMap((rule) => RULES[rule].flatMap((a) => RULES[rule].map((b) => [rule, a, b] as const)));
  it.each(pairs)('%s: %s and %s', (rule, a, b) => {
    const both = stricter(own(rule, a), own(rule, b));
    expect(both.rules[rule]).toBe(rank[Math.max(rank.indexOf(a), rank.indexOf(b))]);
  });

  const all: ReleasePolicy[] = [...names.map((n) => presetPolicy(n, 1)), ...pairs.map(([r, a]) => own(r, a)),
    { ...presetPolicy('development', 1), preset: 'own', files: ['simulation', 'pins'] }];
  it('is never weaker than either, and can be read', () => {
    for (const a of all) {
      for (const b of all) {
        const both = stricter(a, b);
        for (const p of [a, b]) {
          for (const r of ruleNames) expect(rank.indexOf(both.rules[r])).toBeGreaterThanOrEqual(rank.indexOf(p.rules[r]));
          expect(both.files).toEqual(expect.arrayContaining(p.files));
        }
        expect(refusal(both)).toBeUndefined();
      }
    }
  });

  it('adds up the files, and names a preset only for its values', () => {
    const a: ReleasePolicy = { ...presetPolicy('development', 4), preset: 'own', files: ['simulation', 'pins'] };
    const both = stricter(a, presetPolicy('integration', 1));
    expect(both.files).toEqual(['pins', 'c-headers', 'cpp-headers', 'simulation']);
    expect([both.preset, both.number]).toEqual(['own', 4]);
    expect(stricter(presetPolicy('development', 4), presetPolicy('controlled', 1)).preset).toBe('controlled');
  });

  it('keeps the second check of the first, and leaves both as they were', () => {
    const a = { ...presetPolicy('development', 1), recheck };
    const b = presetPolicy('controlled', 1);
    expect(stricter(a, b).recheck).toEqual(recheck);
    expect(stricter(b, a).recheck).toBeNull();
    expect(a).toEqual({ ...presetPolicy('development', 1), recheck });
    expect(b).toEqual(presetPolicy('controlled', 1));
  });
});
