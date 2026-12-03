---
name: dispatch-tasks
description: Split one user request among two or more chosen models with the dispatch_tasks tool. Use when a message or scheduled task addresses several models (or all of them) and the split is not already written out.
---

# Dispatch tasks

Use `dispatch_tasks` when one request is meant for two or more named models. When you already
know each part, call `delegate_task` once per part instead.

1. Get instance ids and models from `orchestrator_capabilities`. Never guess them.
2. Pass the request as written, so a model named beside a part gets that part. Pick 2 to 8
   distinct targets. Put no secrets in the prompt: each child gets a share of it.
3. A free local model (Gemma in LM Studio) writes one task per target. Read the returned tasks.
   If one lost a constraint, send that child the correction.
4. Each result wakes this thread when its child finishes. Do not poll.

If the tool reports that nothing started, say so, or write the parts yourself and delegate them.
