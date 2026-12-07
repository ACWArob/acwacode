import { expect, it } from "vite-plus/test";

import { type StudyAction, studyAttachesPage, studyPrompt } from "./noteStudy.logic";

it.each<[action: StudyAction, onPaper: boolean, prompt: string, attachesPage: boolean]>([
  ["hint", false, "Give me a hint.", true],
  ["hint", true, "Give me a hint on the note sheet.", true],
  ["check", false, "Check my work.", false],
  ["check", true, "Check my work.", false],
  ["solution", false, "Work it out.", true],
  ["solution", true, "Work it out on the note sheet.", true],
])("asks %s (paper: %s) as %j", (action, onPaper, prompt, attachesPage) => {
  expect(studyPrompt(action, onPaper)).toBe(prompt);
  expect(studyAttachesPage(action)).toBe(attachesPage);
});
