# kotrai features

kotrai is a fork of [nabilcode](https://github.com/latrael/nabilcode) by Nabil (latrael),
itself a fork of T3 Code. This page covers what kotrai adds on top. Voice calls are in
[Voice input](./voice-input.md#voice-calls), and plan limits are in
[Usage and limits](./usage.md#track-subscription-limits).

## Automatic agent routing

You don't need to `@` an agent. A message without an `@mention` goes to an agent picked from
what it says:

- **Code** goes to Codex: a code block, or words such as _code_, _bug_, _fix_, _error_,
  _refactor_, _test_, _build_, _deploy_, _commit_, or _script_.
- **Research** goes to Gemini (Antigravity): words such as _research_, _latest_, _news_,
  _search_, _look up_, _compare_, _sources_, _paper_, or _summarize_.
- **Anything else** stays with the channel's last agent and model, so follow-ups continue the
  same conversation.
- **A new channel** with no agent yet goes to Claude Opus.

A topic wins over the last agent, so a code question in a Claude conversation goes to Codex. A
message that matches both topics goes to Codex. A topic only routes to an agent that is set up
and available; otherwise the message falls through to the next rule. Code and research go to that
agent's default model.

The composer shows **Replying to** and the agent before you send. Click it to choose:

- **Auto** routes each message as described above.
- **A model** keeps the channel on that model, even for code or research or after a failed run,
  until you pick another. While that model's usage is used up, someone else answers, and the label
  says who.
- **Everyone** asks every agent in turn. Each one sees the earlier answers, and Claude speaks last
  and sums up what the group decided.
- **Team** is for tasks: the message goes to Claude, who splits it into parts and runs them on the
  agents at the same time, each in its own chat. Sol gets the hardest part, Gemini Flash and the
  free open model, DeepSeek V4.1 Flash (free), take the bulk (several parts at once), and Claude posts each result as it lands,
  then merges them. This needs the Team rule in your full force section below.

An `@mention` in the message always wins. When a message names two or more models
(`@claude @codex`, or `@all`) in an idle chat, a free local model (Gemma in LM Studio, on this
machine) splits it into one task each. You can edit the split; if you leave it alone it sends
after 5 seconds. The models then work at the same time, each in its own chat, and the agent you
were talking to posts each result back here. If the local model isn't running, the agents answer
in turn instead. **Council** still asks everyone the same thing in turn.

To give a job to the free local model, say so in the chat: "let open weight do that", "gemma do
this: list the large files", or "give that to the local model". "That" means the commands or
steps the agent just proposed. The local agent works in the chat's folder, asks before running
commands or writing files that need it, and answers in the same chat; your next message goes back
to the agent you had. It needs the **Local agent (tools)** model from your local chat provider.

In a new chat where you haven't picked or @mentioned an agent, the local model sizes what you're
typing and the bar under the composer shows the choice, such as **Auto · small code change**:
quick tasks go to local Gemma, small code changes to the free Nemotron 3 Ultra on OpenCode (a
free hosted model, which may train on what you send), everyday work to Claude Sonnet and hard
work to Opus. Pick an agent there to overrule it. Scheduled tasks keep the model saved on them.

**Settings → General → Shorten long tool output** (on by default) saves Claude's usage: command
output, web pages and logs over about 2,000 tokens reach Claude as a summary written by the local
model, with the full text saved under `.kotrai/outputs` in the project for Claude to read when it
needs exact lines. Other agents don't let kotrai rewrite their tool output, so it applies to
Claude only.

In **Updates**, **Done** means the agent did what you asked. A run that hit a usage limit, was
stopped, skipped part of the job or only reported why it couldn't is **Logged** instead: grey, at
the bottom, and not counted in the badge. The local model makes that call from the agent's final
message; if it isn't running, finished runs show as Done.

**Updates** opens as a **Feed**: one scroll with every update's headline and message, most urgent
first. **Reply**, **Open** and **Seen** sit under each one, and **Mark all finished as seen**
clears everything marked Done or Logged; **Undo seen** brings them back. **Cards** shows one
update at a time.

Press **Focus**, or **F** on the Updates page, to take updates one at a time, full screen. Swipe
left or press the left arrow for **Seen**. Swipe right or press the right arrow to carry on: it
approves a waiting approval once, answers a yes-or-no question with "yes", and otherwise sends
"continue". The right-hand label says which before you do it, and it won't guess at other
questions. Swipe up, or press the up arrow or Space, to type a reply. Each chat gets one card with
its latest reply; a button such as **+2 earlier** shows the unread ones before it. Every action has
a four-second **Undo**; nothing is sent until it lapses, so closing kotrai within those seconds
sends nothing. On a long message, swipe up from the bottom of it or from the bar underneath.
**Esc** leaves. On a phone or iPad, large **Seen**, **Reply** and **Continue** buttons along the
bottom do the same as the swipes.

Switch **Updates** to **Inbox** to answer everything waiting on you in one stream. Press **Reply**
under a message, or start with `@` and the thread's name (the start of it is enough if only one
thread matches). A typed answer also answers a single question; approvals and multi-part questions
open in their thread. ⌘/Ctrl+Enter sends.

Press **Note** next to send to post messages to the channel without running any agent. Press it
again to go back to agents. Note mode lasts until you reload.

## Watching agents work

When an agent browses, it uses the built-in browser, so you can watch it in the **Browser** tab of
the side panel next to the chat. When an agent makes a PDF, a web page or an image and links it in
its reply, the file opens in the side panel as soon as the reply finishes. This needs the "Show
your work" lines from the full force section below.

## Dashboard

The dashboard shows every project at once. Open it with the grid button in the top bar or
**Open dashboard** in the command palette. Each card shows how many chats are running or need
you, when the project was last active, and its three latest chats, with **New chat** to start
another. Projects with work in progress come first, and the search box filters by name or folder.

Above the projects, a now-playing strip shows the chat that just finished (or one still running)
in a large card, next to a row of other running chats and chats that finished in the last hour.
Turn on **Follow finished tasks** in the dashboard header or the command palette, and kotrai
opens each chat as it finishes, on this device only. It waits while you are typing and switches
at most once every few seconds.

## Full force

In full force, Claude Opus leads: it splits the work and hands parts to other agents in
parallel with the `delegate_task` tool. Agents get this tool only when kotrai runs them. Each
child appears in its own thread, and the lead reads the results and combines them.

You turn it on and set the rules in your global Claude instructions, `~/.claude/CLAUDE.md`. Add a
section like this and change it to fit your plans:

```markdown
## Full force

When I say "full force", or a task splits cleanly into independent parts, lead instead of
doing everything yourself:

- Split the work and give each part to a child with `delegate_task`. Children don't see this
  conversation, so each `task` must stand on its own. Give code tasks `isolation: "worktree"`.
- Use the paid plans first: Claude for planning and review, Codex for code, Gemini
  (Antigravity) for research. `orchestrator_capabilities` lists the exact providers and models.
- Use OpenRouter open models (DeepSeek, Kimi, Qwen, GLM, MiniMax through OpenCode) only when I
  ask for them.
- Run at most 3 children at once. Start the next part when one finishes.
- If a child stops on a usage limit, reassign its task to another paid agent instead of giving
  up.
- Read each child's result with `task_status` once it finishes, check it, and combine the
  results before you answer.
```

Then ask Opus for "full force" in any channel.

### Browser executor

A fallback for browser steps Claude can't finish itself: Claude plans, and a cheap open model does the clicking. Give OpenCode a Playwright `browser`
tool and executor instructions (see [agent setup](./agent-setup/README.md)), and add the browser executor
rule to your full force section. Claude then sends one step at a time ("fill these fields with these
values", "extract these rows"), reads the report, and decides the next step.

### Skills

Agents work better with skills, folders of instructions they load when a task matches. kotrai
agents read them from `~/.claude/skills` (Claude), `~/.agents/skills` (Codex and Gemini CLI) and
`~/.gemini/antigravity-cli/skills` (Antigravity). A good starting set for coding is
[Superpowers](https://github.com/obra/superpowers): `systematic-debugging`,
`test-driven-development`, `verification-before-completion`, `requesting-code-review`,
`receiving-code-review` and `writing-plans`. Copy each skill's folder into those directories.

For tasks that must get done, add a `brute-force` skill: it makes the agent define a checkable
"done", then keep rotating approaches, agents and tools you already have until the check passes,
the same idea as the Ralph loop, with no attempt cap. "Brute force" uses only what's set up;
"brute force external" may also find and install tools from GitHub or the web. Say either phrase in a message to use it. It still stops
for passwords, CAPTCHAs, irreversible actions and expensive models, and asks you.

Add lines to your full force section so the lead names the right skill in each delegated task,
and a Team rule for the Team option:

```markdown
- Name the matching skill in every delegated task: bugs use systematic-debugging, new code uses
  test-driven-development, reviews use requesting-code-review, and nothing is "done" before
  verification-before-completion.
- Team mode: when a message says "(Team:", split the task into independent parts and start them
  all at once with `delegate_task`, cheap agents taking the bulk and Sol the hardest part. Post
  each result as it lands, then merge them into one answer with next steps.
```

## Open models through OpenCode

OpenCode comes with free models that need no key, such as `opencode/deepseek-v4.1-flash-free`
(run `opencode models` to see the current list). Add **OpenCode** from the ACP Registry in
**Settings → Providers** and pick one from the `@` menu. Free models have daily limits, and
OpenCode may keep what you send to them, so they may train on your prompts. Keep private code and
research on local or paid models. Team mode uses DeepSeek V4.1 Flash (free) as its only free slot.

To use more open models (DeepSeek, Kimi, Qwen, GLM, MiniMax) with one paid key:

1. Create an API key at [OpenRouter](https://openrouter.ai).
2. Add **OpenCode** from the ACP Registry in **Settings → Providers**. See
   [ACP providers](./providers-acp.md#add-an-agent).
3. Give OpenCode the key: set `OPENROUTER_API_KEY` in the provider's environment settings, or
   run `opencode auth login` in a server terminal and choose OpenRouter.
4. Pick an OpenCode model from the `@` menu.

Models named in your `~/.config/opencode/opencode.json` sit at the top of OpenCode's model list,
Nemotron and DeepSeek first.

OpenRouter bills these models to your OpenRouter account, not to a subscription.

## Local models

Two models run on your Mac for free, one loaded at a time:

- **Fast** (Gemma 4) reads screenshots and handles quick jobs.
- **Deep** (Qwen 3.8 27B) takes harder private work. It reads text only.

Local jobs use deep by default when it is installed and the Mac has memory to spare. Otherwise they
run on fast, and the answer says so. Agents send reading, summarizing and extracting to the local
helper first and check its answers, so Claude and Codex don't pay to read long logs, files and pages.

1. Install [LM Studio](https://lmstudio.ai) and download the models: a small vision model such as
   `mlx-community/gemma-4-e4b-it-4bit` (about 5 GB) for fast, and optionally Gemma 4 12B or Qwen
   3.8 27B for deep. A model loads when a job arrives. Fast unloads after 10 idle minutes and deep
   after 5; a switch waits for the current request to finish.
2. Copy [`kotrai-local-mcp.mjs`](./agent-setup/kotrai-local-mcp.mjs),
   [`local-chat-acp.mjs`](../../scripts/local-chat-acp.mjs) and
   [`local-repo-map.mjs`](../../scripts/local-repo-map.mjs) into one stable folder, and register
   the first: `claude mcp add -s user local-gemma -- node /path/to/kotrai-local-mcp.mjs`, and
   for Codex add an `[mcp_servers.local-gemma]` entry with `tool_timeout_sec = 300`.
3. Add the "Local helper" rules from [CLAUDE-full-force.md](./agent-setup/CLAUDE-full-force.md)
   to your agents' instruction files.

Agents can run jobs in the background (`wait: false`) and collect them later, and they rate each
answer. The ratings are kept in `~/.kotrai-local/jobs.jsonl`, and the tool shows the running
track record by job type, so agents learn which jobs to send. Small models still miss detail:
treat exact numbers and names in their answers as worth a quick check. Set `LOCAL_MODEL_URL` if
LM Studio's server isn't on port 1111.

### Chat with a local model

You can also pick a local model in the model picker and chat with it directly. It runs on your
Mac and has no tools: it can't read your project, run commands or browse. Fast reads screenshots
and attached text files; deep reads text only. The server starts and the model loads when you send
the first message, with up to 32k of context (less when memory is short), and older turns are
summarized when the conversation outgrows it.

1. Copy [`local-chat-acp.mjs`](../../scripts/local-chat-acp.mjs) and
   [`local-repo-map.mjs`](../../scripts/local-repo-map.mjs) into one stable folder.
2. In **Settings → Providers → Add provider**, select **Show more**, then **Local ACP command**.
3. Enter the full path to `node` (`which node`) as the executable, the script's path as the only
   argument, and a name such as "Local chat". Add `LOCAL_MODEL_URL` or `LOCAL_MODEL` under
   environment overrides if LM Studio isn't on port 1111 or you use another model.

Pick **Local agent (tools)** in its model menu to have the deep local model work in the thread's
folder. It reads, searches and writes files there, moves files, runs git (including pull and push)
and the project's test and build scripts without asking. It asks before anything else: deleting
files, installing packages, force-pushing, running its own scripts, or touching paths outside the
folder. It handles short, concrete jobs best; leave long multi-step work to a bigger agent. With
[rtk](https://github.com/rtk-ai/rtk) installed, its commands run through it to save context.

To let it use a password or token without seeing it, save it in your Keychain with a `kotrai-`
name, for example `security add-generic-password -s kotrai-github -a kotrai -w`, and tell it to
use `{{secret:github}}`. You approve each command that uses one, and the value is cut from the output.

Only the local agent has tools. When you send a request to act while a chat-only local model is
selected, such as "install this", a link to act on, "do it" or "continue", kotrai hands it to the
local agent, or to Claude Sonnet if LM Studio isn't answering. Questions and summaries stay where
you sent them. When the Mac is too busy for the deep model, the local agent runs on Gemma E4B and a
small note in the chat says so; on E4B it asks before writing files or running anything that
changes them.

Once it's added, hover any of your messages in another chat and select **Ask local model** (the
laptop icon). Your words go into the composer unchanged, addressed to the local model, for you to
send. Use it when another agent declines, hits a limit or fails. Attachments aren't carried over.

The picker then offers:

- **Gemma basic** answers directly. It's free and works offline.
- **Gemma assisted** is fully local when Qwen is installed: Qwen plans the steps and checks the
  result, and Gemma does each step. It's slower (three rounds) but more reliable. Without Qwen, a
  stronger hosted model plans and checks instead: OpenCode's free open model when `opencode` is
  installed (daily limits, and it may keep what you send), otherwise a little Claude Haiku through
  `claude`. With neither, it answers with Gemma alone and says so. Set `ASSIST_REASONER` to
  `opencode` or `claude` to use only one, and `ASSIST_OPENCODE_MODEL` to pick the OpenCode model.
- **Deep (local)** appears only when a deep model is installed. When it can't fit in memory, the
  chat says what is using it and offers to try again or answer with Gemma E4B.

Other models loaded in LM Studio also appear, as basic chat.

## Phone access

Your Mac runs the server, and your phone connects to it over [Tailscale](https://tailscale.com).
Install Tailscale on both and sign in to the same tailnet. There are two ways to connect.

|                                             | T3 Code mobile app           | Phone browser                        |
| ------------------------------------------- | ---------------------------- | ------------------------------------ |
| Address                                     | `http://<tailscale-ip>:3774` | `https://<machine>.<tailnet>.ts.net` |
| Automatic routing, voice calls, call screen | No                           | Yes                                  |
| Microphone                                  | The app's own dictation      | Needs HTTPS, which this route has    |

### T3 Code mobile app

1. Install T3 Code from the
   [App Store](https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824) or
   [Google Play](https://play.google.com/store/apps/details?id=com.t3tools.t3code).
2. On the Mac, forward a tailnet port to kotrai:

   ```bash
   tailscale serve --bg --tcp 3774 tcp://127.0.0.1:3773
   ```

3. Find the Mac's Tailscale address with `tailscale ip -4`.
4. Create a pairing link (see [Pairing links](#pairing-links)), change its address to
   `http://<tailscale-ip>:3774`, and paste it into **Add environment** in the app.

The mobile app has no agent picker, so council mode works by message from any app: send
`council` on its own and every later message in that chat goes to Codex, Gemini and Claude in
turn, with Claude answering last. Send `solo` to go back to one agent. Messages that start with
`@` still go only to the agents they name.

When an agent gives you steps to do and you'd rather not spend its usage, or it's out of usage,
send `switch open` (add anything it needs after it). The open model from OpenCode carries out
exactly those steps and reports back, and your next message goes back to Claude.

### Phone browser

1. Your tailnet needs MagicDNS and HTTPS certificates turned on; see
   [Tailscale's HTTPS setup](https://tailscale.com/docs/how-to/set-up-https-certificates).
2. On the Mac, publish kotrai over HTTPS:

   ```bash
   tailscale serve --bg --https=443 http://127.0.0.1:3773
   ```

   **Settings → Sharing & access → Tailscale HTTPS** sets up the same route from the app.

3. Create a pairing link (see [Pairing links](#pairing-links)), change its address to
   `https://<machine>.<tailnet>.ts.net`, and open it in Safari or Chrome on the phone.
4. Add the page to your home screen (in Safari, **Share → Add to Home Screen**) so it opens full
   screen with its own icon.

A browser only allows the microphone on HTTPS, so voice input and calls need this route.

On a phone, the bar at the bottom moves between **Chats**, **Projects**, **Tasks** and
**Settings**. Inside a chat, the arrows button at the top left switches to another chat, and your
phone's swipe-back gesture returns to where you were. The bar steps aside while the keyboard is up.
**Settings** opens as a list of sections, each on its own page.
Press and hold a chat or project for the menu a right-click opens. On iPad, the side panel slides
over the chat; tap outside it to close it. A hardware keyboard uses your usual shortcuts.

### Notifications

kotrai sends push and desktop notifications when a thread needs an approval or an answer, or
fails. Finished chats appear quietly under **Finished** in **Updates**.

- **Phone, iPad or another browser:** turn on **Push notifications** in
  **Settings → General → Notifications**. It works
  with the page closed, needs the HTTPS address, and on iPhone and iPad only from the Home Screen
  app. Tap a notification to open its thread. Nothing is pushed for a thread you're looking at.
- **Mac app:** choose a banner option under **Thread notifications**. Closing the window now hides
  it, so notifications keep coming; **Quit** stops them.

Your computer has to be awake with kotrai running.

### Pairing links

From a checkout of this repository on the Mac, with kotrai running:

```bash
node apps/server/src/bin.ts pair --ttl 60m
```

It prints a link such as `http://127.0.0.1:3773/pair#token=…`, valid for 60 minutes. Keep
everything from `/pair` on and swap the address in front for your phone route. Each link pairs
one device. A paired device reconnects on its own after that, so you only pair once.

### Turn it off

`tailscale serve status` lists your routes. Remove one with `tailscale serve --tcp=3774 off` or
`tailscale serve --https=443 off`.
Revoke a paired phone in **Settings → Sharing & access**. See
[Manage or revoke access](./remote-access.md#manage-or-revoke-access).

### Troubleshooting

- **The Mac loses internet when Tailscale is on.** Another VPN's DNS can conflict with
  Tailscale's. Run `tailscale set --accept-dns=false` on the Mac. Use the Mac's Tailscale IP
  instead of its MagicDNS name if a name stops resolving.
- **The phone can't connect.** Check that both devices show as connected in Tailscale and that
  kotrai is running on the Mac.

## Split screen across projects

The board can show chats from other projects next to the current one, each with its own composer.

- **Add one chat.** Choose **Add card → Thread from another project**. Chats are grouped by
  project, and you can search by chat or project name.
- **Open four projects at once.** Choose **Add card → Split across projects**. The board switches
  to 2×2 and fills its empty slots with the latest chat from each of the three most recently
  active other projects. Cards you already placed stay where they are.

A card from another project shows that project's name in its header. Clicking its title, or
**Focus**, opens the chat in its own project, and the board you left keeps its layout. The split
belongs to the current project's board, like any other layout.

## Study mode

Say "quiz me on torque" and the agent asks one multiple-choice question at a time. Tap a choice to
see whether it was right and why; your letter goes to the agent, which keeps score and asks the
next one. **Full screen** on a question shows it large with your score, which suits an iPad: tap
**Next** to move on and **Exit full screen** to return to the chat.

For other practice, ask for it and the agent shows the questions in the chat, one at a time. There
are four kinds: flashcards, multiple choice, short written (a sentence or three), and long written (a
paragraph or essay). Ask for a kind by name, or let the agent pick; it prefers written questions
when the topic needs explaining. Written questions have a **Hint** button that reveals one hint at
a time, and **Show answer** for when you give up. **Submit for grading** sends your answer and the
rubric to the same chat as your message, and the agent replies with a score per criterion and one
thing to improve. If the chat has no thread yet, the text lands in the composer for you to send.

### Teach me

Attach a PDF, slides or a chapter and say "teach me this" or "lock in". With the `teach-me` skill
from [agent setup](./agent-setup/README.md) installed, the agent maps the material into chunks,
teaches one chunk at a time (plain words, a worked example, then the notation), and asks one check
question before moving on. Say "skip", "slower", "example" or "why" at any point. It ends with a
quiz weighted toward what you missed and keeps its progress in `notes/` so you can continue later.

### Note sheet

Study mode also opens a note sheet beside the chat, so you can write by hand and ask questions at
the same time. Send **start study mode** (or **study mode**, **open notes**, **create note
sheet**) as a message, tap the pencil button in the composer, or pick **Start study mode** in the
command palette. The pencil button hides the sheet again; your notes stay with the chat.

- On iPad and other touch or narrow screens, the side panel has a **Notes** row at the top.
  **New note** opens a blank page on this chat's sheet; tap a recent note to open that chat's sheet.
- Write with an Apple Pencil, a mouse, or a finger. Once you have used a pencil, fingers scroll the
  page instead of drawing.
- Pinch to zoom the page and drag with two fingers to move around it (on a trackpad, pinch and
  scroll). Double-tap with a scrolling finger, or press **Fit**, to go back to full page.
- Pick pen, highlighter, straight line, text, eraser (erases whole strokes), or lasso, plus colour
  and width. Undo and redo work per page.
- With the text tool, tap the page to type in a text box (the width buttons set the text size), and
  tap a box again to edit it. Text an agent added has a coloured bar beside it.
- **Insert image** in the **⋯** menu puts a picture in the middle of the page; you can also paste
  one. Large pictures are shrunk so the sheet can still sync.
- On grid or dot paper, straight lines snap to the grid; on ruled paper they snap to a nearby rule.
- To turn a rough shape into a clean one, keep the pen still for a moment at the end of the stroke.
  Lines, arrows, rectangles, triangles, and ellipses are recognised.
- Draw around strokes, text boxes, and pictures with the lasso to select them, or tap a text box
  or picture to select just that. Drag the selection to move it, or drag its corner handle to
  resize it. The bar below it can duplicate, delete, copy, or **Ask about selection**, which sends
  just that part to the chat. Circle part of a PDF page to ask about it too.
- After **Copy**, turn to any page and tap **Paste** (or press ⌘V) with the lasso or move tool.
- With the move tool, drag anything straight away: a text box, a picture, or a word or small
  drawing. It works with a finger even after you have used a pencil; drag bare paper to scroll.
- Use the page arrows and **Add page** to move between pages. The **⋯** menu has Copy page, Convert
  to typed notes, Attach all pages, Duplicate, Move page left or right, Clear, Delete, and the
  paper style (blank, narrow, lined, wide, grid, dots, Cornell).
- The pages button next to **Add page** shows a strip of page thumbnails under the sheet. Tap one
  to go to that page, hold one and drag it to reorder pages (a mouse just drags), or **+** to add a
  page at the end. A dot marks pages an agent wrote on. The strip stays open or closed on each
  device.
- **Dark paper** in the paper section of the **⋯** menu turns the sheet dark and shows your ink in
  lighter colours. Only the screen changes: pages sent to the chat, copies, and **Save PDF** always
  use light paper and your original colours, which models and printers read best. PDF pages keep
  their own light look.
- The PDF button next to **Add page** opens a PDF, such as lecture slides, as one sheet page per
  PDF page so you can write on top. The PDF is saved in the project's `notes/` folder.
- **Ask about this page** attaches the page to your message as an image. Type your question and
  send it yourself. **Convert to typed notes** attaches the page with a transcription request.
- **Hint**, **Check**, and **Solution** under the toolbar send the current page right away with
  "Give me a hint.", "Check my work.", or "Work it out.", and the answer comes in the chat. Anything
  you had already typed is sent with it. To get the answer as a written page instead, use the
  arrow beside **Hint** or **Solution** and pick **on the note sheet**.
- **Save PDF** downloads every written page as one PDF. On an iPad, choose **Save to Files**.
- For an exam cheat sheet, pick **Make cheat sheet** in the **⋯** menu, say which pages or topics
  to use, and send. The agent fills one letter page in columns, no smaller than 7 pt. Open it from
  the chat, tap **Add to my sheet**, and print it with **Save page as letter PDF**, which warns if any typed text would come out too small.
- Notes sync between your devices through the kotrai server, and **Save PDF** also puts the file in
  the project's `notes/` folder. When you send a message, the page you are on in the sheet goes with
  it if its ink changed, even when you drew it on another device and the sheet is closed where you
  type: write on the iPad, ask on the Mac. Name a page ("check my work on page 3") to send that page
  instead. Models that can't read images get a note that the page is attached. An open sheet picks up ink from your other device within a
  few seconds, and **Check** fetches the newest page before it sends. If a page still looks behind,
  tap the sync button beside **Synced**: it saves the iPad's ink first, then loads the newest copy.
  The iPad is the only device that changes a sheet. Everywhere else, the Mac included, the sheet
  is read-only: you can turn pages, but writing, erasing, deleting or restoring happens on the
  iPad, and the server refuses changes from any other device. **Check my work** attaches the
  page the iPad is showing; if the iPad hasn't sent one in the last 10 minutes, open the sheet
  there and send again. If a save can't reach the server, the sheet says **Not saved**, keeps the
  ink on the iPad and keeps retrying until it goes through. The server keeps every earlier version of each sheet for 48 hours
  (then the newest 50). To go back, open the page menu and choose **Restore earlier version**.
  Restoring adds that version's writing back and never removes anything written since.
- Every "check my work" and every page turn on the iPad also keeps a full copy of the sheet that
  is never overwritten, for 7 days. On the iPad, the page sent with "check my work" shows
  **Restore this copy** in the chat.
- The search button in the toolbar finds typed text, agent text, and page titles across your note
  sheets on this server, and opens the page you pick. Handwriting is not searched.
- Pages an agent makes (hints, solutions, worksheets, cheat sheets) never go onto your handwritten
  sheet. They are kept as **Agent pages**: its step in the chat shows **Agent pages → Page N**, and
  on a Mac they open by themselves. Tap **Add to my sheet** to copy one onto your sheet.

### Focus mode

Focus mode hides the sidebar and the top bar so the chat and the note sheet get the whole screen.
Turn it on with the expand button in the thread header, **Toggle focus mode** in the command
palette, `mod+shift+.`, or by saying **focus mode**. The same button (or **exit focus mode**)
turns it off; Escape does not. The choice is saved per device. Phones keep their own layout, so
focus mode is not offered there.

Maximizing the note sheet (the expand button at the top right of the panel) makes it full screen:
only the paper and one slim toolbar show, with Hint, Check and Solution in it and Ask about this
page and Save PDF in its **⋯** menu. Writing with the Pencil tucks the toolbar away; tap the handle
at the top edge or tap with two fingers to bring it back. **Exit full screen** at its end restores
the panel.

## Install as a Mac app

Build kotrai from this repository and install it like any other app:

1. Install [Vite+](https://viteplus.dev) (`curl -fsSL https://vite.plus | bash`) and Rust from
   [rustup.rs](https://rustup.rs).
2. From the repository root, install dependencies and build the disk image:

   ```bash
   vp i
   vp run dist:desktop:dmg:arm64
   ```

   On an Intel Mac, use `vp run dist:desktop:dmg:x64`. If the build asks for a Rust target, run
   the `rustup target add` command it prints.

3. Open the DMG in `release/` and drag **kotrai.app** into **Applications**.
4. To start it when you log in, add it in **System Settings → General → Login Items**.

To update, pull the latest changes and repeat steps 2 and 3.

## Import chat history

Turn your Claude, ChatGPT, and Gemini history into Markdown that agents can read:

1. Export your data:
   - **Claude:** Settings → Privacy → Export data.
   - **ChatGPT:** Settings → Data controls → Export data.
   - **Gemini:** [Google Takeout](https://takeout.google.com), **My Activity → Gemini Apps**, with
     JSON as the format.
2. From the repository root, run:

   ```bash
   node scripts/import-chat-exports.ts <export.zip | export folder | file.json> <output folder>
   ```

3. Add the output folder as a project in kotrai.

The script recognizes each export by its shape, so you can run it on all three into the same
folder. It writes one file per chat into `claude/`, `chatgpt/`, and `gemini/`, named by date and
title. Gemini's export has no conversations, so each prompt and its answer become one file.

## Scheduled tasks

To run a prompt on a schedule, open **Settings → Scheduled tasks**, or ask an agent to schedule
it. Each task runs on the Mac with its project's model and settings. See
[Scheduled tasks](./project-settings.md#scheduled-tasks-on-mobile).

A usage report runs weekly. It covers every model, including free and local ones, so you can see
how much work moved off paid plans.

## Long chats

Every message re-reads the whole chat, so long chats cost more each turn. Past about 300k tokens,
a notice above the composer offers **Summarize**. It puts a summary request in the composer; once
the agent answers, **New chat with this summary** opens a fresh chat in the same project with the
summary ready to send. You can also run **Start fresh chat with summary** from the command
palette.

If a run fails because the provider rejects its model, the error offers **Retry with …**. It
resends your message to the last agent that worked in the chat and keeps the chat on that agent.

## Receive Telegram notifications

Set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_KOTRAI_URL` (the HTTPS origin you open on your
phone) and a random, private `TELEGRAM_PAIR_CODE` in the Linux server's
[`service.env`](./background-service.md#configure-the-service-environment).
Restart the service and send `/start YOUR_PAIR_CODE` to the bot in a private
chat. The server remembers that chat and grants it access to respond to
approvals and send messages to your threads.

Open **Settings → General → Notifications** to pause Telegram, change quiet
hours or the hourly limit, or opt in to run results. By default the bot sends
up to six alerts per hour and holds alerts from 23:00 to 08:30 Mountain time
for a digest. Use **Open in kotrai** to jump to a thread. Approve or deny a
pending request from its buttons, or reply directly to a single-thread alert
to send a message to that thread.

### Send a task

Send the bot a plain message to start a kotrai thread with it. The bot replies
**Sent to kotrai** with the thread's title and a link. Reply to any bot message
to continue that thread. When a thread you started or continued from Telegram
finishes, the bot sends its final answer back to the chat. Send `/help` for the
list. New threads go to your only active project, or to
`TELEGRAM_VOICE_PROJECT_ID` when you have more than one.

### Send a voice task

Install FFmpeg on the Linux server and make sure it is on the kotrai service's
`PATH`. In **Settings → Voice → Transcription**, select the Linux environment,
download and select **Whisper Small**, and set acceleration to **CPU** under
**Advanced**. The bot uses that local model with automatic language detection
and echoes the transcript in Telegram.

Voice notes start and continue threads the same way as messages. Voice notes
can be up to five minutes.
