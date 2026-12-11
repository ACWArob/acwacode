import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import "../../index.css";
import ChatMarkdown from "../ChatMarkdown";
import { McqQuiz } from "./McqQuiz";

const question = (q: string, figure?: unknown) =>
  [
    "```mcq",
    JSON.stringify({
      q,
      choices: ["Newton", "Newton metre"],
      answer: 1,
      why: "Force times distance.",
      figure,
    }),
    "```",
  ].join("\n");
const agent = (text: string) => ({ item: { type: "assistant_message", text } });

it("tapping a choice reveals the result, sends the letter, and Next shows the next question", async () => {
  await page.viewport(820, 1180);
  const send = vi.fn(async () => {});
  const first = question("Unit of torque?", {
    type: "table",
    alt: "Recreated: measurements",
    rows: [
      ["Force", "Distance"],
      [4, 5],
    ],
  });
  const quiz = (rows: ReadonlyArray<ReturnType<typeof agent>>) => (
    <McqQuiz threadKey="env:thread" rows={rows} busy={false} send={send}>
      <ChatMarkdown text={first} cwd={undefined} />
    </McqQuiz>
  );
  await using screen = await render(quiz([agent(first)]));

  const inlineFigure = page.getByRole("table", { name: "Recreated: measurements" });
  await expect.element(inlineFigure).toBeVisible();
  expect(inlineFigure.element().getBoundingClientRect().top).toBeGreaterThan(
    page.getByText("Unit of torque?").element().getBoundingClientRect().bottom,
  );
  expect(inlineFigure.element().getBoundingClientRect().bottom).toBeLessThan(
    page
      .getByRole("button", { name: /Newton$/ })
      .element()
      .getBoundingClientRect().top,
  );
  await userEvent.click(page.getByRole("button", { name: "Expand figure" }));
  await expect.element(page.getByRole("dialog", { name: "Recreated: measurements" })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Close figure" }));

  await userEvent.click(page.getByRole("button", { name: "Full screen" }));
  const study = page.getByRole("dialog", { name: "Study" });
  await userEvent.click(study.getByRole("button", { name: "Expand figure" }));
  const expanded = page.getByRole("dialog", { name: "Recreated: measurements" });
  await expect.element(expanded.getByRole("cell", { name: "Distance" })).toBeVisible();
  await userEvent.click(expanded.getByRole("button", { name: "Close figure" }));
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

it("renders an inline image, code, and a Vega-Lite plot", async () => {
  const src =
    "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='20'%20height='20'%3E%3Crect%20width='20'%20height='20'/%3E%3C/svg%3E";
  const text = [
    question("Image?", { type: "image", src, alt: "A square" }),
    question("Code?", { type: "code", text: "print(42)" }),
    question("Plot?", {
      type: "vega-lite",
      alt: "A point plot",
      spec: {
        mark: "point",
        data: { values: [{ x: 1, y: 2 }] },
        encoding: {
          x: { field: "x", type: "quantitative" },
          y: { field: "y", type: "quantitative" },
        },
      },
    }),
  ].join("\n\n");
  await using _screen = await render(
    <McqQuiz threadKey="env:thread" rows={[agent(text)]} busy={false} send={undefined}>
      <ChatMarkdown text={text} cwd={undefined} />
    </McqQuiz>,
  );
  await expect.element(page.getByRole("img", { name: "A square" })).toHaveAttribute("src", src);
  await expect.element(page.getByText("print(42)")).toBeVisible();
  await vi.waitFor(() => {
    const plot = page.getByRole("img", { name: "A point plot" }).element();
    expect(plot.querySelector("canvas")?.width).toBeGreaterThan(0);
  });
});
