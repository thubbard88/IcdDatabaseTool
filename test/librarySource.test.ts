// @vitest-environment node
import { expect, it } from 'vitest';
import { sampleProject } from '../src/webview/model/sample';
import { fromFiles, toFiles } from './present';

it('keeps the namespace that a project exports libraries under, and reads a project without one', () => {
  const library = { namespace: 'example-avionics-482137', supplier: 'Example Avionics' };
  const files = toFiles({ ...sampleProject(), library });
  expect(JSON.parse(files['project.json']).library).toEqual(library);
  expect(fromFiles(files).library).toEqual(library);
  expect(fromFiles(toFiles(sampleProject())).library).toBeUndefined();
});
