/** Said where a figure, a last run or a name would stand and the reader sees none of the app's runs (`runs_hidden` in the answer): never 0, never a dash. */
export const RUNS_HIDDEN = "You can't see its runs";

/** Said in place of an app's findings or files to somebody who sees none of its runs: what they may read follows the runs. */
export const FINDINGS_HIDDEN = `${RUNS_HIDDEN}, so its findings are not shown.`;
export const FILES_HIDDEN = `${RUNS_HIDDEN}, so its files are not shown.`;

/** Said by an empty list over every app: there may be others the reader cannot see. */
export const NONE_SEEN = "None you can see. There may be others.";

/** Whether the service says the reader does not see every app in this list. */
export const seesSome = (answer: unknown): boolean => Boolean(answer && typeof answer === "object" && (answer as { runs_hidden?: unknown }).runs_hidden === true);

/** Said where one record's run would be named and the reader cannot see that run. */
export const RUN_HIDDEN = "a run you can't see";
