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
    caption: "Table 1. $F \\cdot d$",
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
  await expect.element(page.getByText(/Table 1\./)).toBeVisible();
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
  await expect.element(expanded.getByRole("columnheader", { name: "Distance" })).toBeVisible();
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

it("moves both anti_join source tables into the card and full-screen quiz", async () => {
  await page.viewport(820, 1180);
  const text = [
    "**Table 1**\n\n| Customer |\n| --- |\n| Alice |\n| Bob |",
    "**Table 2**\n\n| Order owner |\n| --- |\n| Bob |",
    question("Which customer does `anti_join` return?"),
  ].join("\n\n");
  await using _screen = await render(
    <McqQuiz threadKey="env:thread" rows={[agent(text)]} busy={false} send={async () => {}}>
      <ChatMarkdown text={text} cwd={undefined} />
    </McqQuiz>,
  );
  await expect.element(page.getByRole("table").nth(1)).toBeVisible();
  expect(document.querySelectorAll("[data-mcq-card] table")).toHaveLength(2);
  expect(document.querySelectorAll("table")).toHaveLength(2);

  await userEvent.click(page.getByRole("button", { name: "Full screen" }));
  const study = page.getByRole("dialog", { name: "Study" });
  const left = study.getByRole("table").nth(0);
  const right = study.getByRole("table").nth(1);
  await expect.element(left.getByRole("cell", { name: "Alice" })).toBeVisible();
  await expect.element(study.getByText("Table 1")).toBeVisible();
  await expect.element(study.getByText("Table 2")).toBeVisible();
  await expect.element(right.getByRole("cell", { name: "Bob" })).toBeVisible();
  expect(right.element().getBoundingClientRect().top).toBeGreaterThan(
    left.element().getBoundingClientRect().bottom,
  );
});

it("lays out captioned figure arrays and renders quiz math", async () => {
  await page.viewport(1536, 1000);
  const text = [
    "```mcq",
    JSON.stringify({
      q: "Which is $x^2$?",
      choices: ["$x$", "$x \\cdot x$"],
      answer: 1,
      why: "$$\nx^2 = x \\cdot x\n$$",
      figure: [
        { type: "table", caption: "Table 1. $x$", rows: [["Input"], [2]] },
        { type: "table", caption: "Table 2. $x^2$", rows: [["Output"], [4]] },
      ],
    }),
    "```",
  ].join("\n");
  await using _screen = await render(
    <McqQuiz threadKey="env:thread" rows={[agent(text)]} busy={false} send={async () => {}}>
      <ChatMarkdown text={text} cwd={undefined} />
    </McqQuiz>,
  );
  await userEvent.click(page.getByRole("button", { name: "Full screen" }));
  const study = page.getByRole("dialog", { name: "Study" });
  const first = study.getByRole("table").nth(0);
  const second = study.getByRole("table").nth(1);
  await expect.element(first.getByRole("columnheader", { name: "Input" })).toBeVisible();
  await expect.element(second.getByRole("columnheader", { name: "Output" })).toBeVisible();
  expect(second.element().getBoundingClientRect().left).toBeGreaterThan(
    first.element().getBoundingClientRect().right,
  );
  await vi.waitFor(() => expect(study.element().querySelectorAll(".katex")).toHaveLength(5));
  const choices = study.element().querySelectorAll<HTMLButtonElement>("button[aria-pressed]");
  await userEvent.click(choices[1]!);
  await vi.waitFor(() => expect(study.element().querySelectorAll(".katex")).toHaveLength(6));
});
