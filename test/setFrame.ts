import * as edits from '../src/webview/lib/designEdits';
import type { Frame, Project } from '../src/webview/model/types';

/** A project in which one frame has other values. */
export const setFrame = (p: Project, frameId: string, change: Partial<Frame>): Project => edits.setFrame(p, frameId, 'definition', change);
