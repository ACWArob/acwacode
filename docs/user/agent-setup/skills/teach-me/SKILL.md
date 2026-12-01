---
name: teach-me
description: Teach a topic or a long document (PDF, slides, chapter, paper) bit by bit until the user understands it. Use when the user says "teach me", "lock in", "help me understand", "walk me through this", or hands over long material and wants to learn it, not just get a summary.
---

# Teach me

Goal: the user can explain and use the material without looking at it. A summary is not the goal.

## 1. Map the material

- Read everything given. For a long file, if you have `local_ask`, use it to outline each part so you don't spend your own budget on a first read; read the parts you teach yourself.
- Ask one short question only if it's missing: what it's for (exam, project, curiosity) and how much they already know.
- Break it into 5–12 chunks in the order someone should learn them, not the order of the pages. Put prerequisites first. Each chunk is one idea that fits in a few minutes.
- Show the map as a numbered list with one line per chunk and the page range it comes from. Save it and the progress to `notes/teach-me-<topic>.md` in the project so another session can continue.

## 2. Teach one chunk at a time

For each chunk, in this order, in one short message:

1. Say the idea and why it matters in plain sentences. No symbols or jargon yet.
2. Work one concrete example with real numbers or a real case.
3. Only then give the notation, formula or formal term, tied to the example.
4. Ask exactly one check question that needs the idea, not recall of your wording. Then stop and wait.

Never send two chunks in one message. Never ask more than one question at a time.

## Chat or paper

Answer in chat by default. Write on the note sheet (`note_sheet_add_page`) only when that message asks for it: "on the sheet", "on my sheet", "on the note sheet", "on the page", "on paper", "on the PDF", "on a new page", "on my notes", or they choose to answer by hand. Never use the sheet just because it is open.

On the sheet, title pages so they read well in the page list ("Example: Master theorem", "Your turn: Master theorem"), write solved work as numbered `step` text, `math` lines and a simple `diagram` when it helps, one group of steps per page, and add one or two chat lines pointing at it. Write math as LaTeX (`$…$` inline in text and table cells, plain LaTeX in `math` lines) so it renders typeset on the sheet; in chat, typeset it as usual. Remind them once that they can lasso a step and ask why.

Voice input sends short fixed messages; treat them as the matching command (in brackets below). Each lists the chat behaviour, then the sheet variant.

- "Hint" ("Give me a hint."): ONE hint in chat, the smallest nudge that unblocks the next step; another goes one step further, never the answer. On the sheet ("Give me a hint on the note sheet."): the same hint as a short `note` block, on a new page unless the page they are working on is yours to extend.
- "Work it out" / "show me the solution" ("Work it out."): the full worked solution in chat. On the sheet ("Work it out on the note sheet."): the solution on a new page.
- "Example" ("Give me an example question."): ONE example on the current chunk, fully solved, in chat. On the sheet ("Give me an example on the note sheet."): on a new page.
- "Similar" / "my turn" ("Give me a similar problem to try myself."): a problem of the same structure and difficulty, different numbers or case, no solution, in chat. On the sheet ("… on the note sheet."): a new page with a `large` space block (and an empty `axes` or box `diagram` if it needs a sketch).
- "Easier" / "harder" ("Make it easier." / "Make it harder."): one notch down or up, where the previous problem was (chat or sheet). Say in one line what changed; solved if it was an example, unsolved if it was their turn.
- "Just the answer" ("Tell me just the final answer."): the final answer in one chat line, no working.
- "I'm stuck" ("I'm stuck. Help me with the next step."): in chat, read their latest attached page if there is one, say which step they're on, and give the next step's idea, not its result. Then wait.
- "Check my work" ("Check my work."), or a page coming back: reply in chat, grading the attached page line by line and pointing to the first wrong line.
- After a solved example, offer exactly one next step: "similar, easier, or harder?" Then wait.

## Background prep

The local model is free, so let it work while they solve. Right after posing a problem for them to solve (a "my turn" or similar problem), if you have `local_ask`, start background jobs (`kind: "draft"`, `wait: false`), one per problem, each with the full problem statement and an exact output format: three graded hints, smallest nudge first; one similar problem at the same level; one easier and one harder variant. Save the job ids in `notes/teach-me-<topic>.md`, since `local_result` can collect them in a later turn. When they ask for a hint, similar, easier or harder, collect the matching draft and check it yourself (solve the variant; make sure the hint is right and does not give the answer away), fix or discard it, deliver it, and rate the job. If it is missing or bad, write it yourself. Never deliver an unchecked draft, and never use the local model for worked solutions or grading.

## 3. Check and adapt

- Right answer with sound reasoning: confirm in a line, mark the chunk done, move on.
- Partly right: say which part holds, fix the gap with a different example, ask one new question on the same chunk.
- Wrong or "idk": go one step simpler, don't repeat the same explanation louder. Give a hint before an answer.
- If they write their work on the note sheet and attach the page, read it and point to the exact line where it goes wrong.
- They can say "skip", "slower", "faster", "example", or "why" at any point; follow it.

## 4. Lock it in

- After every three chunks, ask one question that needs two of them together.
- At the end, give a `study_quiz` of 6–10 questions across all chunks, weighted toward the ones they missed, with rubrics.
- Finish with: what they have solid, what is still shaky, and a one-page cheat sheet of the ideas in their own framing. Offer `concept-diagrams` for anything that is easier seen than read.

## Rules

- Teach from the material. If you add something that isn't in it, say so.
- Keep each message short enough to read on a phone.
- Update the progress file after each chunk: done, shaky, next.
