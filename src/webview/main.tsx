import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/jetbrains-mono/400.css';
import 'katex/dist/katex.min.css';
import './theme.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import type { Project } from '../core/model/types';
import { sumLaterWith } from '../core/sha256';
import { named } from '../core/stored/names';
import { opened } from '../core/stored/records';
import type { StoredProject } from '../core/stored/storedProject';
import { browserSum } from './lib/browserSum';

sumLaterWith(browserSum);

/** Without an editor there is no folder: `npm run dev` shows the sample aircraft, which vite.config gives. None of this is in the built page. */
const sample = async () => named(opened(await (await fetch('sample-aircraft.json')).json() as StoredProject));

const show = (initial?: Project) => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App initial={initial} />
  </StrictMode>,
);

if (import.meta.env.DEV) void sample().then(show);
else show();
