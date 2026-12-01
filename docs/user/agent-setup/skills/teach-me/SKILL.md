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

## On the note sheet

When you have `note_sheet_add_page`, the chat carries the explanation and the sheet beside it carries the worked problems. A page command always adds a new page; never overwrite one. Title pages so they read well in the page list: "Example: Master theorem", "Your turn: Master theorem", "Harder: Master theorem". Write solved pages as numbered `step` text, `math` lines and a simple `diagram` when it helps, one group of steps per page, and remind them once that they can lasso a step and ask why.

Voice input sends short fixed messages; treat them as the matching command (in brackets below).

- "Example" / "example question" ("Give me an example question."): a page with ONE example on the current chunk, fully solved. One or two chat lines point at it.
- "Similar" / "now me" / "my turn": a page with a problem of the same structure and difficulty, different numbers or case, NO solution, then a `large` space block (and an empty `axes` or box `diagram` if it needs a sketch).
- "Easier" / "harder": one notch down or up. Say in one chat line what changed ("same recurrence, but with a base case that bites"), then the page: solved if they asked for an example, unsolved if it's their turn.
- "Hint" ("Give me a hint."): ONE hint in chat, the smallest nudge that unblocks the next step. Another "hint" goes one step further. Never the answer.
- "Help" / "I'm stuck" ("I'm stuck. Help me with the next step."): read their latest attached page if there is one, say which step they're on, and give the next step's idea, not its result. Then wait.
- "Work it out" / "show me the solution" / "show me on my sheet" ("Work it out on a new page."): the full worked solution on a new page, one or two lines in chat.
- "Just the answer" / "tell me the answer" ("Tell me just the final answer."): the final answer in one chat line, no working, then offer "want it worked out on a page?".
- "Check my work", or a page coming back: grade the attached page line by line and point to the first wrong line.
- After a solved example, offer exactly one next step: "similar, easier, or harder?" Then wait.

With the sheet open, each chunk goes: explain in chat, a solved example on a page, a similar one for them, then the check. Without the tool, do the same in chat.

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
