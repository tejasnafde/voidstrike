/** Takes one line for the log. Never pass a room token: a log gets shared. */
export type Log = (text: string, warn?: boolean) => void;

/** The desktop shell writes console lines that start with [vs] to its log file. */
export const consoleLog: Log = (text, warn = false) => (warn ? console.warn : console.info)(`[vs] net ${text}`);

export const silent: Log = () => {};

export const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;
