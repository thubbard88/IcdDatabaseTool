export const RECORD: string;
export function oldFiles(dir: string, files: Record<string, string>): string[];
export function blockHeaders(at: { testCase: { name: string; kind: string; dir: string }; folder: string }): Promise<void>;
