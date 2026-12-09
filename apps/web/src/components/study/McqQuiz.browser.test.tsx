import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import "../../index.css";
import ChatMarkdown from "../ChatMarkdown";
import { McqQuiz } from "./McqQuiz";

const question = (q: string) =>
  `\`\`\`mcq\n{"q":"${q}","choices":["Newton","Newton metre"],"answer":1,"why":"Force times distance."}\n\`\`\``;
const agent = (text: string) => ({ item: { type: "assistant_message", text } });

it("tapping a choice reveals the result, sends the letter, and Next shows the next question", async () => {
  await page.viewport(820, 1180);
  const send = vi.fn(async () => {});
  const first = question("Unit of torque?");
  const quiz = (rows: ReadonlyArray<ReturnType<typeof agent>>) => (
    <McqQuiz threadKey="env:thread" rows={rows} busy={false} send={send}>
      <ChatMarkdown text={first} cwd={undefined} />
    </McqQuiz>
  );
  await using screen = await render(quiz([agent(first)]));

  await userEvent.click(page.getByRole("button", { name: "Full screen" }));
  const study = page.getByRole("dialog");
  const choice = study.getByRole("button", { name: /Newton$/ });
  await expect.element(choice).toBeVisible();
  expect(choice.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(48);
  await userEvent.click(choice);

  await expect.element(study.getByText("Not quite. It is B.")).toBeVisible();
  await expect.element(study.getByText("Force times distance.")).toBeVisible();
  await expect.element(study.getByText("Score 0/1")).toBeVisible();
  expect(send.mock.calls).toEqual([["A"]]);

  await userEvent.click(study.getByRole("button", { name: "Next" }));
  await expect.element(study.getByText("No new question yet.")).toBeVisible();
  expect(send.mock.calls).toEqual([["A"]]);
  await screen.rerender(quiz([agent(first), agent(question("Unit of work?"))]));
  await expect.element(study.getByText("Unit of work?")).toBeVisible();

  await userEvent.click(study.getByRole("button", { name: "Exit full screen" }));
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});
