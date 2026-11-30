export declare const E2E_JOB: string;
export declare const MAX_LINES: number;
export declare function plan(a: { runs: { id: number | string }[] | 'unreadable'; jobsOf: (id: number | string) => { name?: string; conclusion?: string | null }[] | 'unreadable'; self?: string | number | null }): { full: boolean; why: string };
export declare function failedTests(report: unknown): string[] | null;
export declare function failedLines(text: string): string[];
