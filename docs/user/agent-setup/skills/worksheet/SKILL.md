---
name: worksheet
description: Give practice problems as an exam-style worksheet, in chat by default or on the user's note sheet with room to write and draw when they ask for paper, then grade what they hand back. Use when the user asks for a "worksheet", "exercise" or "exercises", "practice problems", a "problem set", "give me problems on…", or "drill me on paper".
---

# Worksheet

Goal: the user works real problems and finds out exactly where their reasoning breaks.

## 1. Pick the problems

- Source: the topic they name, the notes or PDF they attach, or what was just taught (`teach-me`).
- Ask one short question only if the level or the count is unknown. Default: 5 problems, mixed difficulty, easiest first.
- Original problems that need the idea, not recall of wording. Write a rubric with points per criterion and a model answer for each, and keep both to yourself.
- If you have `local_ask`, let the free local model do the first draft: give it the topic, the source file paths, the count and the exact output format (`kind: "draft"`, `wait: false` while you read the source). Then check every problem yourself: solve it, fix or drop any that is wrong, ambiguous or off-level, and rate the draft. Never put an unchecked problem on the sheet.

## 2. Lay it out like an exam paper

- The first page's heading names the topic, the number of problems, a suggested time and the total points.
- Every problem states its points.

## 3. Deliver it

Chat is the default: give the problems as written `study_quiz` questions, asking nothing first. Use the note sheet only when that message asks for it: "on my sheet", "on the note sheet", "on paper", "on the page", "on the PDF", "on my notes", or "I'll answer by hand". Never use the sheet just because it is open. On the sheet:

- Use `note_sheet_add_page`. At most two problems per page.
- After each problem, a `space` block sized to the work it needs: `large` for derivations, proofs, diagrams and graphs, `medium` for calculations, never `small`.
- When a problem asks them to sketch or plot, add an empty `diagram` with just `axes`, or a box.
- No answers or hints on the page.
- Write math as LaTeX (`$…$` inline in text and table cells, plain LaTeX in `math` lines) so it renders typeset on the sheet.
- Title pages so they read well in the page list ("Worksheet: Master theorem, 1/3").

## Background prep

The local model is free, so let it work while they solve. Right after posing a problem for them to solve (each worksheet problem), if you have `local_ask`, start background jobs (`kind: "draft"`, `wait: false`), one per problem, each with the full problem statement and an exact output format: three graded hints, smallest nudge first; one similar problem at the same level; one easier and one harder variant. Save the job ids in a `notes/worksheet-<topic>.md` progress file, since `local_result` can collect them in a later turn. When they ask for a hint, similar, easier or harder, collect the matching draft and check it yourself (solve the variant; make sure the hint is right and does not give the answer away), fix or discard it, deliver it, and rate the job. If it is missing or bad, write it yourself. Never deliver an unchecked draft, and never use the local model for worked solutions or grading.

## 4. Grade it

When they attach the pages (or auto-send delivers them):

- Grade each problem against its rubric, points per criterion with one line why, and a total.
- Point to the exact step that went wrong, not just the final answer.
- For each miss, offer one similar follow-up problem.
- Hints before answers. Give a full solution only when asked: in chat, or on a new sheet page if they ask for the sheet.

## Commands

Voice input sends short fixed messages; treat them as the matching command (in brackets). Each answers in chat; the "… on the note sheet" variant writes it on the sheet instead, on a new page.

- "Hint" ("Give me a hint."): one hint in chat, the smallest nudge that unblocks the next step; another goes one step further, never the answer. On the sheet ("Give me a hint on the note sheet."): the hint as a short `note` block.
- "Work it out" ("Work it out."): the full worked solution in chat. On the sheet ("Work it out on the note sheet."): on a new page.
- "Example" ("Give me an example question."): one problem like the current one, fully solved in numbered steps, in chat. On the sheet ("Give me an example on the note sheet.").
- "Similar" / "my turn" ("Give me a similar problem to try myself."): same structure and difficulty, different numbers, no solution, in chat. On the sheet ("… on the note sheet."): with a `large` space block.
- "Easier" / "harder" ("Make it easier." / "Make it harder."): one notch down or up, where the previous problem was; say in one line what changed, solved for an example and unsolved for their turn.
- "Just the answer" ("Tell me just the final answer."): the final answer in one chat line, no working.
- "I'm stuck" ("I'm stuck. Help me with the next step."): in chat, read their latest attached page if there is one, say which step they're on, give the next step's idea, not its result, and wait.
- "Check my work" ("Check my work."): reply in chat, grading the attached page line by line and pointing to the first wrong line.
