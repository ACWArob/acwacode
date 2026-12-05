<p align="center">
  <img src="./docs/assets/kotrai-logo.svg" width="120" alt="kotrai logo: a sea-green north star surrounded by small stars" />
</p>

<h1 align="center">kotrai</h1>
<p align="center"><i>Knights of the Round Table AI</i></p>

<p align="center">One app for all your coding and chat agents: Claude, Codex, Gemini, and open models like DeepSeek, Kimi and Qwen, with channels, a board for your docs, study mode, voice calls, and phone access.</p>

<p align="center">
  <img src="./docs/screenshots/board.png" width="100%" alt="The kotrai board on a demo robotics project: the #force-close channel with a note, a Claude Opus 5.5 reply with code and a table, and a later note, beside README and decisions notes opened as Markdown cards; the sidebar lists channels for three projects and the Codex plan usage" />
</p>

kotrai runs the agents already on your machine (Claude Code, Codex, Gemini through Antigravity, OpenCode, and other ACP agents) on your own subscriptions. Each project gets `#channels` where you just type: kotrai picks the right agent, or you `@` one, several, or all of them. A board beside the chat holds the project's notes, PDFs, and diffs, and you can reach all of it from your phone or by voice.

> **Credits.** kotrai is a fork of [nabilcode](https://github.com/latrael/nabilcode) by Nabil (latrael), itself a fork of [T3 Code](https://github.com/pingdotgg/t3code). Thank you, Nabil, for the app and its style.

## What kotrai adds

**No `@` needed, and one click to switch.** A message without an `@mention` goes to an agent picked from what it says: code to Codex, research to Gemini, and anything else to the channel's last agent, or Claude Opus in a new channel. Click **Replying to …** next to send to keep a chat on any model you choose, ask **Everyone** (they discuss and Claude sums up), or call the **Team** (Claude splits the task and runs the parts on all the agents at the same time, then merges the results). The **Note** toggle posts a message without running any agent. [Automatic agent routing](./docs/user/kotrai.md#automatic-agent-routing)

<p align="center">
  <img src="./docs/screenshots/model-picker.png" width="80%" alt="The Replying to menu open over the composer, offering Auto, Everyone, Team, and individual Claude, Codex, and Gemini models" />
</p>

**Full force, with skills.** Claude Opus leads and hands research, code, and review to other agents in parallel through the `delegate_task` tool. A short "Full force" section in `~/.claude/CLAUDE.md` sets the rules: which plan carries most of the work, paid plans before open models, at most three helpers at once, and a task that hits a usage limit goes to another agent. Agents also get coding skills (systematic debugging, test-first coding, code review, checking work before calling it done), and the lead names the right one for each job. [Full force](./docs/user/kotrai.md#full-force)

**Several agents, one message.** `@claude @codex review this` or `@all` sends to each agent in turn as one message, and later agents see the earlier answers.

**Updates.** Every result and question from your agents in one feed, most urgent first. Press **Focus** to take them one at a time, full screen: **Seen**, **Reply**, or carry on, by swipe or arrow key.

<p align="center">
  <img src="./docs/screenshots/updates.png" width="49%" alt="The Updates feed with one chat under Needs you, asking which dark background a site should use, above a list of finished results" />
  <img src="./docs/screenshots/focus.png" width="49%" alt="Focus mode showing that question full screen, with Seen, Reply, and Continue along the bottom and their arrow keys" />
</p>

**Voice calls.** On a phone, the browser version opens straight into a full-screen call screen; on the desktop, the phone button in the composer starts a hands-free call: talk, then pause or tap **Done talking**, and the agent answers out loud. The people button starts a **council call** where every agent answers in its own voice. The call screen shows agent bubbles that light up as each one speaks, a live "What they're doing" feed, and a chat picker that searches every project. [Voice calls](./docs/user/voice-input.md#voice-calls)

**Phone access.** Pair the official T3 Code app, or add the browser version to your home screen, over Tailscale. The browser version has routing and voice calls, and its HTTPS route lets the phone use the microphone. [Phone access](./docs/user/kotrai.md#phone-access)

<p align="center">
  <img src="./docs/screenshots/phone.png" width="80%" alt="Three phone screens: a chat with the bottom bar for Chats, Projects, Tasks, and Settings; the Updates feed; and a Focus card with large Seen, Reply, and Continue buttons" />
</p>

**Chrome extension.** Chat with any kotrai agent from Chrome's side panel, or hand it a task that it works through in its own window of your Chrome, with your sign-ins. [Chrome extension](./apps/extension/README.md)

<p align="center">
  <img src="./docs/screenshots/extension.png" width="70%" alt="The kotrai Chrome side panel twice, with Chat, Tasks, and Plan tabs: the list of recent chats across projects, and the force-close chat with its steps, code, and table above the model picker and the This page button" />
</p>

**Open models.** Add OpenCode from the ACP Registry with an OpenRouter key to use DeepSeek, Kimi, Qwen, GLM, MiniMax, and more. [Open models through OpenCode](./docs/user/kotrai.md#open-models-through-opencode)

**Usage that makes sense.** The Usage page opens on **Plan left**, how much of each subscription remains. The API-equivalent figure is labeled **API value**, an estimate rather than a bill. [Usage and limits](./docs/user/usage.md)

**A real Mac app.** Build a DMG, drag **kotrai** into Applications, and start it at login. [Install as a Mac app](./docs/user/kotrai.md#install-as-a-mac-app)

**Bring your history.** Turn Claude, ChatGPT, and Gemini exports into Markdown folders you can open as a project. [Import chat history](./docs/user/kotrai.md#import-chat-history)

**Study mode.** Say "start study mode" and the screen splits: the chat on the left, a handwriting note sheet on the right, made for an iPad and Apple Pencil. [Study mode](./docs/user/kotrai.md#study-mode)

- **Write:** pressure-sensitive pen, highlighter, eraser, a line tool that snaps to the grid, shapes that straighten when you hold, a lasso to move or resize anything, typed text boxes and images, on lined, grid, dot, Cornell or blank pages.
- **Ask:** the page you are on goes with your message, so "check my work" needs no extra taps. Lasso one step and ask about just that.
- **Agents write back:** "work it out", "give me an example" or "give me a worksheet on recurrences" puts a page on your sheet with numbered steps, typeset math, tables and simple diagrams, or exam-style problems with room to answer by hand, which the agent then grades.
- **PDFs:** open slides or a problem set and write on top of each page; save your notes as a PDF into the project.
- **Everywhere:** sheets sync between iPad, Mac and phone through your own kotrai server.
- **Skills:** `teach-me` teaches a long PDF one chunk at a time, `worksheet` makes practice sets, `mock-exam` imitates a real exam; quizzes and flashcards still run in the thread.

<p align="center">
  <img src="./docs/screenshots/study.png" width="100%" alt="Study mode: a chat about a recurrence on the left and, on the right, page 1 of 2 of a grid-paper note sheet with typeset steps and a table written by the agent, the answer circled in red pen, and Hint, Check, and Solution buttons" />
</p>

**Voice.** Hold Option+D to dictate, with your chat's own terms fed to the transcriber running on your Mac. Whole-phrase commands work hands-free: "next page", "hint", "work it out", "send". [Voice input](./docs/user/voice-input.md)

**Free local models.** Two models on your Mac through LM Studio: a fast one (Gemma 4, reads screenshots) and a deep one (Qwen 3.8 27B, for harder private work). Agents hand them reading and summarizing jobs and check the answers. [Local models](./docs/user/kotrai.md#local-models)

**Long chats and retry.** Past about 300k tokens a notice offers a summary and a fresh chat, and a run that fails on a rejected model offers **Retry with …** on the last agent that worked. [Long chats](./docs/user/kotrai.md#long-chats)

**Scheduled tasks.** Run a prompt on a schedule from **Settings → Scheduled tasks**, or ask an agent to set one up. [Scheduled tasks](./docs/user/kotrai.md#scheduled-tasks)

Also: a seagreen theme, Claude in Chrome on by default, and a native arm64/x64 install fix for Macs running Terminal under Rosetta.

## Quick start

1. **Install.** Install [Vite+](https://viteplus.dev) and Rust from [rustup.rs](https://rustup.rs), then build and install the Mac app:

   ```bash
   curl -fsSL https://vite.plus | bash
   vp i
   vp run dist:desktop:dmg:arm64
   ```

   Open the DMG in `release/` and drag **kotrai.app** into **Applications**. Details, Intel Macs, and login items: [Install as a Mac app](./docs/user/kotrai.md#install-as-a-mac-app).

2. **Sign in to your agents.** kotrai uses the CLIs you are signed in to: `claude auth login` for Claude Code, `codex login` for Codex, and the `agy` CLI for Gemini through Antigravity. Check them in **Settings → Providers**, and add [OpenCode](./docs/user/kotrai.md#open-models-through-opencode) for open models.

3. **Set up your phone.** Join the Mac and phone to the same Tailscale tailnet, publish kotrai over HTTPS, and pair:

   ```bash
   tailscale serve --bg --https=443 http://127.0.0.1:3773
   node apps/server/src/bin.ts pair --ttl 60m
   ```

   Open the pairing link on the phone with its address changed to your Mac's `https://<machine>.<tailnet>.ts.net`, then add it to the home screen. For the official T3 Code app instead, see [Phone access](./docs/user/kotrai.md#phone-access).

## How it works

The Mac runs the kotrai server, which owns your projects, threads, and agent sessions. The desktop app, browser tabs, and phones are clients that connect to it over WebSocket, so a conversation started on one shows up on all of them. Agents run on the Mac as their own CLIs (Claude Code, Codex, Antigravity, OpenCode), signed in to your own plans. Tailscale carries the connection when you're away from the Mac.

## From nabilcode

kotrai keeps everything nabilcode built on top of T3 Code:

### Channels

- **`#channels` per project.** Each project in the sidebar holds its channels. **General** channels sit outside any project for everything else.
- **`@` any agent.** `@claude`, `@codex`, `@gemini` (or `@antigravity`), `@grok`, or `@kiro` runs that agent with the channel as context. You can also pick a specific model from the `@` menu. Without an `@`, kotrai [picks the agent for you](./docs/user/kotrai.md#automatic-agent-routing). Every reply shows which agent wrote it.
- **Keep talking to the last agent.** Plain follow-ups go to the channel's last agent with the same model and effort. The composer says who you're replying to. Press **Note** to post notes without running an agent, and press it again to go back.
- **Effort per mention.** When you `@` a model, its reasoning control (Low to Max, plus Fast where the model supports it) appears in the composer for that message.
- **Notes stay in order.** Notes and agent turns appear in the order you posted them.
- **Clean out a channel.** **Clean out** clears the history and ends the agent session but keeps the channel, so you can start fresh without making a new one.
- **Settle what's done.** A finished channel shows a one-click **Settle**, and **Un-settle** brings it back. Auto-settle is off by default. When you turn it on, it never hides a channel with a result you haven't read.

<p align="center">
  <img src="./docs/screenshots/mention.png" width="80%" alt="The @ menu open in a channel, listing @claude, @codex, and @gemini, then individual models from Claude, Codex, and Antigravity" />
</p>

### The board

- **A bento board per project.** Pick Focus, Split, Bento (8+4), or 2×2. Drag cards between slots and drag an edge to resize; widths snap to a 12-column grid. Each project keeps its own layout.
- **Thread cards.** The live channel is the main card. Open other channels beside it, then click **Focus** to swap one into the main card.
- **Split screen across projects.** **Add card → Thread from another project** puts a chat from any project on the board, labeled with its project and ready to reply in. **Split across projects** switches to 2×2 and fills the empty slots with the latest chats of your three most recently active other projects.
- **Notes, documents, and diffs as cards.** In the Files drawer, open Markdown, PDFs, and HTML pages from the repo, or notes and PDFs from Cabinet. PDF and HTML previews are read-only, and HTML pages can load relative assets in their folder and subfolders. Use **Open document…** in the command palette to search your home folder or paste a path. Diff cards show a thread's full diff.
- **Links in chat open on the board.** Clicking a Markdown, PDF, or HTML link in a message opens it as a card. The board moves from Focus to Split to Bento as you open more, and back again as you close them.
- **Edit Markdown in place.** Click **Edit** on a note card and write in its formatting (**Rich**) or as raw Markdown (**Text**). Press ⌘S to save back to Cabinet or the repo. If the note changed in Cabinet while you were editing, you choose whether to reload or overwrite.
- **Quote from PDFs.** Select text and choose **Cite to thread** to attach it to your next message, or **Save quote to Cabinet** to keep it.
- **Terminals in the sidebar.** A project's **New terminal** button opens a shell in its root or in one of its worktrees. Each terminal has its own row, so you can leave it and come back. The shell keeps running while you're away.

### Cabinet

- **Cabinet notes that stay in sync.** `[[wikilinks]]` open the linked note. Ticking a checklist box saves it to Cabinet. Edits made in Cabinet appear in the open card.
- **`@` mentions for Cabinet.** Type `@` in the composer to mention a Cabinet note. The agent gets its id and fetches the full note with Cabinet's tools.
- **Agents that know your project.** **Ingest into Cabinet** links a repo to a Cabinet project and copies its README, AGENTS.md, CLAUDE.md, and `docs/` into Cabinet as notes. Agents then get Cabinet's MCP tools and a short project brief on their first turn.
- **Memory proposals.** When an agent wants Cabinet to remember something, it proposes it instead of writing it. Approve, edit, or reject proposals in the dock under the board. Badges show which channels and projects have proposals waiting.

<p align="center">
  <img src="./docs/screenshots/cabinet-settings.png" width="80%" alt="Settings, Cabinet panel showing a connected Cabinet with agent tools active, the base URL, both tokens stored, HTTP MCP transport, and Test connection" />
</p>

### Agents and usage

- **Your subscriptions.** kotrai drives the agents you are already signed in to. It does not resell tokens.
- **Limits at a glance.** **Usage → Plan left** shows session and weekly quota, with reset times, for Codex, Claude, and Antigravity. Antigravity's limits come from the `agy` CLI's own sign-in in your system keychain, so macOS asks for permission the first time.
- **Antigravity subagents.** Antigravity's subagent activity streams into the channel, nested under the step that started it.
- **Spare resets.** **Settings → Usage** shows the Codex and Claude limits, says whether agents may use Codex, and keeps your banked ChatGPT resets with their expiry times. [Plan usage and spare resets](./docs/user/usage.md#plan-usage-and-spare-resets)
- **Bring your history.** The Welcome page imports Claude Code and Codex history, and Antigravity conversations started in Zed. Imported Antigravity threads continue with their full context.
- **Private by default.** Usage telemetry is off unless you set `T3CODE_TELEMETRY_ENABLED=true`.

<p align="center">
  <img src="./docs/screenshots/usage.png" width="49%" alt="Usage, Plan left tab with session and weekly quota bars and reset times for Claude Code, Codex, and Gemini, and spare reset counts for Claude Code and Codex" />
  <img src="./docs/screenshots/spare-resets.png" width="49%" alt="Settings, Usage panel with Codex and Claude limits, an OK badge for agents using Codex, and the Spare ChatGPT resets list" />
</p>

## Develop

To work on kotrai itself, run it from source.

### 1. Install the toolchain

kotrai uses [Vite+](https://viteplus.dev). Install its `vp` command, then install dependencies from the repository root:

```bash
curl -fsSL https://vite.plus | bash
```

```bash
vp i
```

If your shell can't find `vp` (nvm can reorder `PATH`), call it directly as `~/.local/share/vite-plus/bin/vp`.

You also need at least one agent installed and signed in, for example `claude auth login` for Claude Code, `codex login` for Codex, or signing in to the `agy` CLI for Antigravity.

### 2. Start the app

To run the desktop app:

```bash
vp run dev:desktop
```

To run the server and the web app instead:

```bash
vp run dev
```

Open the **pairing URL** the dev runner prints. The bare address alone won't sign a new browser in.

If another process already uses the default ports (5733 and 13773), shift them:

```bash
T3CODE_PORT_OFFSET=200 vp run dev:desktop
```

Dev state lives in `~/.t3/dev`, separate from any installed copy.

### 3. Connect Cabinet

Start Cabinet from its own repository. Use a sandbox library while you try things out:

```bash
pnpm cabinet init ~/Cabinet-Sandbox --sample
```

```bash
pnpm cabinet start --library ~/Cabinet-Sandbox
```

In Cabinet, under **Settings → Agents**, create two tokens:

- a **harness token** with **Can review memory proposals** turned on. kotrai uses it for reading, writing, and reviewing proposals. Agents never receive it.
- a plain **agent token**. Agents use it for Cabinet's MCP tools.

Then in kotrai, go to **Settings → Cabinet**. Turn Cabinet on, set the base URL (use `http://127.0.0.1:4747` rather than `localhost`), and paste both tokens. The status should read **Connected**, and **Agent tools** should read **Active**.

### 4. Try it

1. In the sidebar, hover a project and choose **New channel**.
2. Press **Note** and write down your plan, then press **Note** again and ask for the work, or `@claude` (or another agent) to pick one.
3. Keep replying to the same agent, or press **Note** to jot something down without running it.
4. Hover the project and choose **Ingest into Cabinet**, then switch the Files drawer to **Cabinet** to open notes and PDFs as cards.
5. Review anything the agent proposes in the **Memory Proposals** dock.

To watch a turn without paying for a model, `@replay-dev` in a channel. It replays recorded turns through the real pipeline for free.

## Checks

```bash
vp run check:changed
```

This runs format, lint, knip, typecheck, and the tests next to your changes. For a single file, run `vp test run <file>`. Browser tests need Playwright's Chromium once:

```bash
cd apps/web && vp exec playwright install chromium
```

## License

[MIT](./LICENSE). kotrai is forked from [nabilcode](https://github.com/latrael/nabilcode) by Nabil (latrael), itself forked from [T3 Code](https://github.com/pingdotgg/t3code) by T3 Tools.
