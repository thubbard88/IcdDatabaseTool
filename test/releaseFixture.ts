import { designOf } from '../src/storage/migrate';
import { stored } from '../src/storage/names';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';

/** The sample with its three errors mended and everything committed. */
export function releasable(): Project {
  const p = sampleProject();
  delete p.roles['ICD-MSG-0150'].EICAS;
  p.signals = p.signals.map((s) => ({ ...s, latencyMs: undefined }));
  p.signals.forEach((s) => delete s.latencyMs);
  return { ...p, committed: designOf(stored(p)) };
}
