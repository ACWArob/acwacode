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
