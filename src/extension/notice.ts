/**
 * For a notification of the editor. It makes a link of `[text](command:…)`, and one that runs a command when it is clicked, whoever
 * wrote the text: a name in a project, or an answer of the server that repeats one. With a space between the two it is plain text.
 */
export const noLinks = (text: string): string => text.replaceAll('](', '] (');
