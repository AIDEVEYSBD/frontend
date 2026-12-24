"use client";

import { OutcomesBody } from "../outcomes";
import { ResultsPage } from "./page";

/** `/outcomes`: the page, with the figures of every tool over a window as its "All tools". */
export function OutcomesView() {
  return <ResultsPage summary={(win) => <OutcomesBody win={win} />} />;
}
