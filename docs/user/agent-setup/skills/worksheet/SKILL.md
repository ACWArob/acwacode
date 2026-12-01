---
name: worksheet
description: Put practice problems on the user's note sheet as an exam-style worksheet with room to write and draw, then grade the pages they hand back. Use when the user asks for a "worksheet", "exercise" or "exercises", "practice problems", a "problem set", "give me problems on…", or "drill me on paper".
---

# Worksheet

Goal: the user works real problems by hand, on paper-like pages, and finds out exactly where their reasoning breaks.

## 1. Pick the problems

- Source: the topic they name, the notes or PDF they attach, or what was just taught (`teach-me`).
- Ask one short question only if the level or the count is unknown. Default: 5 problems, mixed difficulty, easiest first.
- Original problems that need the idea, not recall of wording. Write a rubric with points per criterion and a model answer for each, and keep both to yourself.
- If you have `local_ask`, let the free local model do the first draft: give it the topic, the source file paths, the count and the exact output format (`kind: "draft"`, `wait: false` while you read the source). Then check every problem yourself: solve it, fix or drop any that is wrong, ambiguous or off-level, and rate the draft. Never put an unchecked problem on the sheet.

## 2. Lay it out like an exam paper

- The first page's heading names the topic, the number of problems, a suggested time and the total points.
- Every problem states its points.

## 3. Deliver it on the sheet

- Use `note_sheet_add_page`. At most two problems per page.
- After each problem, a `space` block sized to the work it needs: `large` for derivations, proofs, diagrams and graphs, `medium` for calculations, never `small`.
- When a problem asks them to sketch or plot, add an empty `diagram` with just `axes`, or a box.
- No answers or hints on the page.
- Title pages so they read well in the page list ("Worksheet: Master theorem, 1/3").
- Without the tool, give the problems as written `study_quiz` questions instead.

## 4. Grade it

When they attach the pages (or auto-send delivers them):

- Grade each problem against its rubric, points per criterion with one line why, and a total.
- Point to the exact step that went wrong, not just the final answer.
- For each miss, offer one similar follow-up problem.
- Hints before answers. Give a full solution only when asked, worked on a new sheet page.

## Commands

Page commands add a new page; never overwrite one. Voice input sends short fixed messages; treat them as the matching command (in brackets).

- "Example" ("Give me an example question."): one problem like the current one, fully solved in numbered steps. One or two chat lines point at the page.
- "Similar" / "my turn": same structure and difficulty, different numbers, no solution, a `large` space block.
- "Easier" / "harder": one notch down or up; say in one chat line what changed, then the page, solved for an example and unsolved for their turn.
- "Hint" ("Give me a hint."): one hint in chat, the smallest nudge that unblocks the next step; another "hint" goes one step further. Never the answer.
- "Help" / "I'm stuck" ("I'm stuck. Help me with the next step."): read their latest attached page if there is one, say which step they're on, give the next step's idea, not its result, and wait.
- "Work it out" / "show me the solution" ("Work it out on a new page."): the full worked solution on a new page, one or two lines in chat.
- "Just the answer" ("Tell me just the final answer."): the final answer in one chat line, no working, then offer "want it worked out on a page?".
- "Check my work": grade the attached page line by line and point to the first wrong line.
