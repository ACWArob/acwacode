import { expect, it } from "vite-plus/test";

import { type StudyAction, studyPrompt } from "./noteStudy.logic";

it.each<[action: StudyAction, onPaper: boolean, prompt: string]>([
  ["hint", false, "Give me a hint."],
  ["hint", true, "Give me a hint on the note sheet."],
  ["check", false, "Check my work."],
  ["check", true, "Check my work."],
  ["solution", false, "Work it out."],
  ["solution", true, "Work it out on the note sheet."],
])("asks %s (paper: %s) as %j", (action, onPaper, prompt) => {
  expect(studyPrompt(action, onPaper)).toBe(prompt);
});
