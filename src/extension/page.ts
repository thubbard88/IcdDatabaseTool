import { randomBytes } from 'node:crypto';

/**
 * The page the webview shows. Only the script that carries the nonce of this
 * page may run, so the nonce must not be one that can be guessed. Knows nothing
 * of the editor, so it can be tested on its own.
 *
 * With `run`, the page is told which run made it and the address of the file that lasts as long as that run: see alive.ts.
 */
export function workbenchPage(cspSource: string, asset: (name: string) => string, run?: { id: string; mark: string; control: string }): string {
  const nonce = randomBytes(24).toString('base64');
  const csp = [
    "default-src 'none'",
    `style-src ${cspSource} 'unsafe-inline'`,
    `font-src ${cspSource} data:`,
    `img-src ${cspSource} data:`,
    `script-src 'nonce-${nonce}'`,
    // To read that file.
    ...(run ? [`connect-src ${cspSource}`] : []),
  ].join('; ');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ICD Workbench</title>${run ? `
<meta name="icd-run" content="${run.id}" data-mark="${run.mark}" data-control="${run.control}">` : ''}
<link rel="stylesheet" href="${asset('index.css')}">
</head>
<body>
<div id="root"></div>
<script type="module" nonce="${nonce}" src="${asset('index.js')}"></script>
</body>
</html>`;
}
