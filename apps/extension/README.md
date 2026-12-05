# kotrai Chrome extension

Chat with any kotrai agent from Chrome's side panel, or hand it a task, and it works in your own
Chrome, with your sign-ins, through its `browser_*` tools.

## Install and pair

1. Update and restart kotrai, then build the extension from the repo: `vp i`, then
   `vp run --filter @t3tools/extension build`.
2. In Chrome open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**, and
   pick `apps/extension/dist`.
3. In kotrai create a pairing link (**Settings → Connections**, or
   `node apps/server/src/bin.ts pair` on the server's machine), click the kotrai toolbar icon, and
   paste the link. It works with localhost, LAN and Tailscale addresses.

After pulling changes, build again and press reload on `chrome://extensions`. A pairing lasts 30
days.

The **Local agent (tools)** model gets the browser tools from `scripts/local-chat-acp.mjs`; if your
local chat provider runs a copy of that script, copy it again, with `local-repo-map.mjs`.

## Use

- **Chat, Tasks, Plan** are modes of one panel, each with its box at the bottom.
- **Chat:** talk to an agent, or ask it to act: it opens pages in the agents window, clicks, types
  and scrolls, and each step shows in the chat as it happens. **Enter** sends, **Shift+Enter** adds a line. The history button lists
  recent kotrai threads from every project; the pencil starts a new chat. New chats go to
  **No project** unless you choose one.
- **Share this tab** (the tab's name in the message box): while it is on, each message carries that
  tab's main text (nothing from its form fields), address and selection, so you can ask for a summary
  or an explanation. The agent in that chat can also act on the tab, and shows a banner while it
  does. Turning it off, switching tabs or closing the panel ends that. Only one tab is shared at a
  time, and it is never closed for you.
- **Make a plan** or **Make tasks** (the **Make** menu): type a goal, and an agent writes a draft in
  the chat instead of doing it. An agent may also offer one when you describe a big job. Edit its
  rows and agents, then press **Start**, or **Open in Plan** for a plan. Nothing starts before that.
  While a chat is drafting it has no browser; send it an ordinary message to give it back. Its other
  tools are only asked, not blocked, to stay unused.
- **Tasks:** write a task, pick an agent and send it. Right-click a page or selection and choose
  **Send … to kotrai agent** to start from it.
- **Plan:** one lane per agent, each with what it does and the sites it owns (`example.com`, or a URL
  prefix such as `example.com/forms`). A lane cannot open another lane's sites. Describe the whole
  job in the box to have an agent draft the lanes.
- **Agents:** the button naming the agent opens a short list. Search finds any other model,
  **All models** unfolds them all, and the star pins or unpins one. A new chat, task or plan starts
  on the model you picked last, or Claude Sonnet. Lanes and drafted rows start on Sonnet. Models
  marked **chat only** cannot control the browser, so they can chat but cannot run a task or a lane.
- **Open-weight models:** **Local agent (tools)**, OpenCode's free **DeepSeek V4.1 Flash** and
  **Groq gpt-oss-120b** can all work in the browser. Groq's free tier takes only small requests, so
  its models run on a short prompt with the browser tools alone, even outside the panel, and can be
  slow while its per-minute limit refills. The local agent uses the 12B model when it fits in memory
  and the smaller Gemma otherwise, and says so in the chat.
  Stars and the last pick are kept in the extension, apart from kotrai's favorites.
- **Stop all** (the red button, or the toolbar icon's right-click menu) stops tasks, lanes and the
  chats you sent from the panel. **Unpair** is under **⋯**.
- When an agent asks to run something that needs approval, approve it in kotrai; the panel can only
  decline.

Apart from a tab you share, agents work only in their own tabs, in one separate minimized window.
A task's tabs close when it finishes, and the window closes with its last tab. A tab stays open when
the agent needs you: press **Show** in the panel to bring it to the front. The panel shows your
current tab's title and icon; it reads a page only while you share it.

Pages are read and filled with ordinary content scripts. Chrome's debugger is used only when it will
not capture a screenshot otherwise, for that one picture; Chrome shows its debugging bar for that
moment.

These checks run in the extension. They recognize fields by their type, `autocomplete` and names, so
a site that disguises a secret field can slip past them. Codes written in page text are hidden when
the text announces them, not otherwise. Agents act with your sign-ins: a page can try to talk an
agent into something, so watch tasks that touch accounts that matter.
