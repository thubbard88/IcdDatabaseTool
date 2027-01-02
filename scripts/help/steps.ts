import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setRate } from '../../src/core/blocks/edit';
import { blocksOf } from '../../src/core/blocks/find';
import { smallPng } from './smallPng';
import type { Workbench } from './workbench';

/** The steps of docs/help/*.md in their order, with a picture where a page has one. It stops when a control or a text is not there, so a change of the steps in a page needs the same change here. */

export const TO = 'docs/help/pictures';
const MOST_BYTES = 150_000;
const LABELS = 'samples/puffin-p212/supplier/borealis-ah3-labels.csv';
const SSM = '00 = Failure warning, 01 = No computed data, 10 = Functional test, 11 = Normal operation';
const PAGE = { in: '.work' };

const taker = (w: Workbench) => async (name: string, ...parts: string[]) => {
  const png = smallPng(await w.picture(...parts));
  if (png.length > MOST_BYTES) throw new Error(`${name}.png has ${png.length} bytes, and ${MOST_BYTES} is the most. Take a smaller part.`);
  writeFileSync(path.join(TO, `${name}.png`), png);
  console.log(`${name}.png`);
};

/** The pages of the software blocks. Each takes back what it changes, so they need a copy of the sample of their own only because the others commit. */
export async function runBlocks(w: Workbench) {
  const { click, box, fill, choose, key, see } = w;
  const take = taker(w);
  /** A diagram, all of it. */
  const diagram = async (name: string) => { await click('Fit', PAGE); await take(name, '.work .cv-frame'); };
  const blocks = async () => { await click('Software', { in: 'header' }); await click('Blocks', { in: 'header' }); };
  const root = async () => { await click('Root blocks', { in: '.work', tag: 'a' }); await box('fcc,', true); };
  const undo = async () => { await click('Undo', { in: 'header, .savebar' }); };
  const TRY = 'section[aria-label="Try it"]';
  /** Enter held down in a field of "Try it". */
  const hold = async (label: string, value: string, times: number) => { await fill(label, value, PAGE); for (let n = 0; n < times; n++) await key('Enter'); };

  // software-blocks.md
  await blocks();
  await box('fcc,', true);
  await box('trim_law,');
  await see('trim_law.cpp', '.work');
  await box('air_data,');
  await see('Makes one altitude', '.work');
  await click('List', { in: '.work', tag: 'button' });
  await see('Blocks inside fcc');
  await click('Diagram', { in: '.work', tag: 'button' });
  await diagram('blocks-root');

  // draw-blocks.md
  await click('Add block', PAGE);
  await fill('Name', 'flight_log', PAGE);
  await choose('Kind', 'code block', PAGE);
  await click('Add', { in: '.work', tag: 'button' });
  await box('flight_log,');
  await fill('Port name', 'air_temp', PAGE);
  await choose('Data type', 'float', PAGE);
  await click('Add port', PAGE);
  await click('air_temp', { in: '.work li', tag: 'button' });
  await fill('Unit', 'degC', PAGE);
  await key('Enter');
  await click('Join from…', PAGE);
  await click('fcc.air_temp', { in: '.work', tag: 'button' });
  await see('Joined fcc.air_temp to flight_log.air_temp');
  await diagram('blocks-lines');
  await click('Key of the lines', PAGE);
  await see('thick line: an array');
  await click('Data types', PAGE);
  await click('Data types', PAGE);
  for (let n = 0; n < 4; n++) await undo();
  await see('No unsaved changes');

  // block-rates.md
  await box('air_data,', true);
  await diagram('blocks-rates');
  await root();
  await box('torque_schedule,');
  await fill('Rate in Hz', '20', PAGE);
  await key('Enter');
  await see('whole number', '.work');
  await undo();
  await see('No unsaved changes');

  // state-machine.md
  await box('takeoff_phase,', true);
  await box('State Takeoff,');
  await diagram('blocks-chart');
  await click('on_ground', { in: TRY, tag: 'label' });
  await fill('torque_left, in %', '90', PAGE);
  await fill('torque_right, in %', '90', PAGE);
  await click('Step', { in: TRY, tag: 'button' });
  await click('Step', { in: TRY, tag: 'button' });
  await see('Step 2. Active: Takeoff › Confirming.', TRY);
  await hold('torque_left, in %', '90', 50);
  await see('Step 52. Active: Takeoff › Confirming.', TRY);
  await key('Enter');
  await see('Step 53. Active: Takeoff › Armed.', TRY);
  await click('Start again', { in: TRY, tag: 'button' });

  // logic-block.md
  await root();
  await box('air_data,', true);
  await box('altitude_monitor,', true);
  await diagram('blocks-monitor');
  await fill('alt_left', '12000', PAGE);
  await fill('alt_right', '12500', PAGE);
  await click('Step', { in: '.work', tag: 'button' });
  await hold('alt_right', '12500', 20);
  await see('Step 21 is done', '.work');
  await fill('alt_right', '12000', PAGE);
  await click('Step', { in: '.work', tag: 'button' });
  await see('Step 22 is done', '.work');
  await click('on_ground', { in: '.work form', tag: 'label' });
  await click('Step', { in: '.work', tag: 'button' });

  // block-tests.md
  await click('Software', { in: 'header' });
  await click('Requirements', { in: 'header' });
  await click('Of software blocks', PAGE);
  await see('15 requirements');
  await take('blocks-requirements', '.work table');

  // block-conflicts.md. It is the last, as it saves.
  await blocks();
  await box('fcc,', true);
  await box('torque_schedule,');
  await fill('Start step', '2', PAGE);
  await key('Enter');
  await w.otherPerson((p) => {
    const done = setRate(p, blocksOf(p).find((b) => b.name === 'torque_schedule')!.id, 10, 3);
    if ('refused' in done) throw new Error(done.refused);
    return done.project;
  });
  await click('Save', { in: '.savebar', tag: 'button' });
  await see('Someone else changed the same value');
  await take('blocks-conflict', 'section[aria-label="Questions about the blocks"]');
  await click('Keep mine');
  await click('See the result');
  await see('How the program runs, compared with the stored version');
  await click('Use this');
  await click('Save', { in: '.savebar', tag: 'button' });
  await see('No unsaved changes');
  await click('Release', { in: 'header' });
  await click('Changes', { in: 'header' });
  await click('Compare', { in: '.work', tag: 'button' });
  await click('Compare the blocks on the diagram', PAGE);
  await see('torque_schedule starts at step 2', '.work');
}

export async function run(w: Workbench) {
  const { click, fill, choose, key, see } = w;
  const take = taker(w);
  const open = async (workspace: string, screen: string) => { await click(workspace, { in: 'header' }); await click(screen, { in: 'header' }); };
  const openLru = async (name: string) => { await open('Aircraft', 'Installed LRUs'); await click(name, { in: '.work', tag: 'a, button' }); };
  const save = async () => { await click('Save', { in: '.savebar', tag: 'button' }); await see('No unsaved changes'); };

  // start.md
  await see('Where do I start?');
  await take('start-four-steps', '.work section :: Where do I start?');
  await open('Aircraft', 'Installed LRUs');
  await take('start-installed-lrus', '.work .panel h2 :: LRUs', '.work tr :: AHRS-1');

  // describe-an-lru.md
  await click('Descriptions', { in: 'header' });
  await click('Add a description');
  await click('Start with the part and its ports');
  await fill('Name', 'AH-4 Standby Attitude Unit', PAGE);
  await fill('Manufacturer', 'Borealis Instruments', PAGE);
  await fill('Part number', 'BI-AH4-01', PAGE);
  await click('Add port');
  await fill('ID of port 1', 'A429-TX1');
  await choose('Protocol of A429-TX1', 'ARINC 429');
  await choose('Direction of A429-TX1', 'Transmit');
  await fill('Supported rates of A429-TX1', '100000');
  await take('describe-part-and-port', '.desc-main .panel :: Part number');
  await click('Apply', PAGE);
  await click('Sends', { in: '.desc-main', tag: 'button' });
  await click('Paste rows on A429-TX1');
  await fill('Paste rows from a spreadsheet or a PDF', readFileSync(LABELS, 'utf8').split(/\r?\n/).slice(1, 4).join('\n').replaceAll(',', '\t'));
  await see('14 to 28, sign 29');
  await fill('Name of the new message', 'AH4_ATTITUDE');
  await choose('Subsystem', 'Navigation', PAGE);
  await take('describe-paste-rows', '.desc-main section.panel[aria-label="Words on A429-TX1"]');
  await click('Apply 2 signals');
  await see('Added 2 signals on A429-TX1');
  await click('Add word on A429-TX1');
  await fill('Label, octal', '332');
  await fill('Rate (Hz)', '50', PAGE);
  await fill('First data bit', '15');
  await fill('Scale, per count', '0.001');
  await fill('Name of the new signal', 'Lateral Acceleration');
  await choose('Type', 'Number (float)', PAGE);
  await fill('Unit, if it has one', 'g');
  await fill('Minimum', '-4', PAGE);
  await fill('Maximum', '4', PAGE);
  await click('Requirements (optional)');
  await fill('Required rate (Hz)', '25');
  await fill('Required resolution', '0.01');
  await fill('Specified delay (ms)', '25');
  await fill('End-to-end limit (ms)', '100');
  await click('Apply');
  await see('Sends 1, all complete');
  await take('describe-sends', '.desc-main .panel :: By port, then word or frame');
  await save();

  // install-and-connect.md
  await click('Install it', { in: '.desc-main' });
  await fill('Name', 'AHRS-2', PAGE);
  await choose('Subsystem, optional', 'Navigation');
  await click('Continue');
  await choose('A429-TX1, ARINC 429', 'New bus for this port');
  await fill('Name of the new ARINC 429 bus', 'A429-AHRS-2');
  await take('install-wire-the-port', '.work h1 :: Wire the ports', '.work button :: Continue', '.work .panel :: New buses');
  await click('Continue');
  await see('it reaches no LRU that can read it');
  await click('Continue to review');
  await click('Apply to working copy');
  await see('AHRS-2 is in the working copy');
  await save();
  await openLru('PFD-1');
  await choose('Bus for A429-RX2', 'A429-AHRS-2');
  await take('install-ports-of-pfd-1', '.work .panel :: Edit this type');
  await save();
  await open('Aircraft', 'Connections');
  await see('A429-AHRS-2');

  // subscribe.md
  await openLru('PFD-1');
  await click('Add a need');
  await choose('Port', 'A429-RX2', { in: '.desc-main' });
  await click('Choose a message that is described already');
  await fill('Name of need 3', 'Standby attitude');
  await choose('Accepts at need 3', 'PFD_EXPECTS_ATTITUDE');
  await click('A429-RX2 ARINC 429', { in: '.desc-main', tag: 'input' });
  await click('Add the need');
  await see('PFD-1 needs Standby attitude, and no source is assigned.');
  await click('Change all 2');
  await click('Back to PFD-1 › Receives');
  await click('Assign Standby attitude');
  await see('The closest sender');
  await click('Show differences: AHRS-2');
  await take('subscribe-differences', '.work tr :: Standby attitude required', '.work tr :: The closest sender');
  await click('Open the sender');
  for (const label of ['324', '325']) {
    await click(`Edit label ${label} of ARINC 429`);
    await fill('SSM, bits 30–31', SSM);
    await click('Apply', PAGE);
    if (label === '324') await take('subscribe-change', '.work h2 :: Edit label 324', '.work .note :: AH4_ATTITUDE 1.0', '.work tr :: SSM 10');
    await click('Change', PAGE);
  }
  await click('Back to PFD-1 › Receives');
  await click('Assign Standby attitude');
  await choose('Source for Standby attitude', 'AHRS-2.AH4_ATTITUDE');
  await click('Use this source');
  await see('3 of 3 required needs have a source');
  await take('subscribe-needs', '.work .panel h2 :: Needs', '.work tr :: Standby attitude required');
  await openLru('PFD-2');
  await choose('Bus for A429-RX2', 'A429-AHRS-2');
  await click('Assign Standby attitude');
  await choose('Source for Standby attitude', 'AHRS-2.AH4_ATTITUDE');
  await click('Use this source');
  await see('3 of 3 required needs have a source');
  await save();

  // software-endpoints.md
  await openLru('AHRS-2');
  await click('See its software variables');
  await click('+ Add variable, SIL for [Pitch Angle]');
  await fill('SIL for [Pitch Angle]', 'sil.ahrs_2.pitch_angle');
  await key('Enter');
  await see('sil.ahrs_2.pitch_angle is the variable of [Pitch Angle] in SIL');
  await take('software-lru-page', '.work .panel :: What each software endpoint calls');
  await open('Software', 'Endpoints');
  await click('SIL', { in: '.work table', tag: 'a, button' });
  await see('8 signals are open in Desktop SIL');
  await click('Fill many…');
  await choose('At the LRU', 'PFD-1');
  await fill('Pattern', 'sil.{lru}.{from}.{signal}');
  await see('3 variables to make');
  await take('software-fill-many', '.work section :: Fill many variables of PFD-1');
  await click('Apply 3 variables');
  await click('Fill many…');
  await choose('At the LRU', 'PFD-2');
  await fill('Pattern', 'sil.{lru}.{from}.{signal}');
  await click('Apply 3 variables');
  await click('Fill many…');
  await choose('At the LRU', 'AHRS-2');
  await fill('Pattern', 'sil.{lru}.{signal}');
  await click('Apply 2 variables');
  await see('No signal is open in Desktop SIL');
  await open('Software', 'Endpoints');
  await click('+ Add endpoint…');
  await click('+ Integration bench');
  await choose('Start new endpoint 1 from', 'The names of SIL (');
  await click('Add 1 endpoint and show it');
  await open('Software', 'Signal bindings');
  await choose('Configuration', 'Desktop SIL', PAGE);
  await click('Check connections', PAGE);
  await see('Ready.', '.work');
  await click('Export connection plan', PAGE);
  await save();

  // check.md
  await open('Analysis', 'End to end');
  await choose('Installed LRU', 'AHRS-2', PAGE);
  await choose('Signal', '[Lateral Acceleration]', PAGE);
  await choose('Receiver and path', 'To PFD-1', PAGE);
  await see('PFD-1 sampling rate is not configured');
  await click('Change how PFD-1 reads: PFD-1 sampling rate is not configured');
  await fill('Sample rate, Hz', '10');
  await key('Enter');
  await click('Back to End to end');
  await see('126.1 ms, by estimate · limit 100 ms');
  await take('check-end-to-end', '.work .panel :: How it is calculated');
  await open('Analysis', 'Checks');
  await see('can arrive 26.1 ms past its 100 ms end-to-end limit');
  await take('check-findings', '.work .panel h2 :: Open', '.work tr :: EIS_ALIVE');
  await click('Compare rates', PAGE);
  await fill('PFD-1 sample rate, Hz', '20');
  await see('+23.9 ms');
  await take('check-candidate', '.work .panel h2 :: Current and candidate', '.work .panel :has(> .muted) :: Axis in ms');
  await click('Preview changes');
  await click('Apply', { in: '.work', tag: 'button' });
  await click('Back to Checks');
  await see('Resolved: ');
  await click('Accept warning for EIS_ALIVE');
  await fill('Reason for accepting EIS_ALIVE', 'Life sign for the maintenance tool. No LRU reads it.');
  await click('Accept', { in: '.work table' });
  await see('Accepted with a reason: EIS_ALIVE');
  await see('Open errors 0');
  await save();

  // commit-and-release.md
  await open('Release', 'Changes');
  await fill('Change message, required', 'AHRS-2 installed. PFD-1 and PFD-2 read it as standby attitude.');
  await take('commit-message', '.work .panel :: Change message, required');
  await click('Commit', { in: '.work', tag: 'button.primary' });
  await see('as r4, and saved');
  await open('Release', 'Baselines');
  await click('Release baseline 1.1', { in: '.work', tag: 'button' });
  await take('release-confirm', '.work .panel :: Confirm release');
  await click('Confirm release');
  await see('Released 1.1 from r4, and saved.');

  // upgrade.md
  await click('Descriptions', { in: 'header' });
  await click('ADU-7 Air Data Unit', { in: '.desc-list' });
  await click('Revisions', { in: '.desc-main', tag: 'button' });
  await take('upgrade-revisions', '.desc-main .panel h2 :: Revisions', '.desc-main tr :: from 1.0');
  await click('Upgrade LRUs to 1.1');
  await click('ADU-R', { in: '.desc-main', tag: 'input' });
  await see('rate 4 Hz becomes 8 Hz');
  await take('upgrade-one-lru', '.desc-main :is(h2, h3, h4) :: Upgrade LRUs: ADU-7', '.desc-main tr :: 88 names', '.desc-main li :: ADU_AIR_DATA_429 on A429-ADU-R');
  await click('Upgrade 1 LRU');
  await see('ADU-R is now on ADU-7 Air Data Unit 1.1.');
  await click('Release revision 1.1', { in: '.desc-main', tag: 'button' });
  await click('Confirm release', { in: '.desc-main', tag: 'button.primary' });
  await see('Released ADU_AIR_DATA_429 1.1 and ADU-7 Air Data Unit 1.1, and saved.');
  await click('Change message step by step', { in: '.desc-main' });
  await choose('Message', 'ADU_AIR_DATA_429', PAGE);
  await fill('Rate (Hz), label 213', '16');
  await click('Continue');
  await click('Continue');
  await click('ADU-R', { in: '.work', tag: 'input' });
  await click('Continue to review');
  await see('rate 8 Hz becomes 16 Hz');
  await take('upgrade-review', '.work .panel :: What changes');
  await click('Apply to working copy');
}
