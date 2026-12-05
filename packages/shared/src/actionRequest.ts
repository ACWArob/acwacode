// Tells a request to do something from a question or a summary, so it only reaches a model with tools.

import { withoutSharedPage } from "./sharedPage.ts";

const URL_PATTERN = /\bhttps?:\/\/\S+/giu;
// More text than this around a link is pasted material to read, not an instruction about the link.
const LINK_REQUEST_MAX_CHARS = 400;
const HEAD_CHARS = 400;

const FILLER =
  "(?:(?:ok(?:ay)?|yes|yeah|yep|sure|great|cool|nice|perfect|alright|all right|sounds good|hey|now|so|and|also|then|next|please|pls|just|go)\\b[\\s,.!:-]*)*";
const ASKING =
  "(?:(?:(?:can|could|will|would) you|i (?:need|want) you to|i(?:'|’)d like you to|let(?:'|’)?s|help me(?: to)?) )?(?:(?:please|pls) )?";

/** A short reply telling the agent to carry out or finish what is already on the table. */
const FOLLOW_UP = new RegExp(
  `^(?:(?:yes|yeah|yep),? (?:please|pls)[\\s.!]*$|${FILLER}${ASKING}(?:do(?=[\\s.!]*$)|(?:do (?:it|that|this|so)|go (?:ahead|on|for it)|continue|proceed|keep going|carry on|try (?:it|again)|retry|finish|run it)\\b[\\s\\w,.!]{0,40}$))`,
  "iu",
);
const TEXT_ONLY = new RegExp(
  `^${FILLER}${ASKING}(?:summari[sz]e|explain|translate|rewrite|proofread)\\b`,
  "iu",
);
const COMMAND = new RegExp(
  `^${FILLER}${ASKING}(?:install|uninstall|clone|download|execute|run|deploy|commit|push|set ?up)\\b`,
  "iu",
);
const TOOL_COMMAND = new RegExp(
  `^${FILLER}${ASKING}(?:npm|pnpm|yarn|bun|npx|git|pip3?|brew|uv) (?:install|i|add|run|test|build|pull|push|clone|commit|checkout|status|fetch|merge|init|upgrade|update)\\b`,
  "iu",
);
// These verbs also edit prose, so they need something on the machine to act on.
const CHANGE = new RegExp(
  `^${FILLER}${ASKING}(?:get|add|edit|create|delete|remove|rename|move|copy|fix|update|write|save|open|make|change|build|check|read|search|find|list|apply|implement|refactor|test|start|stop|restart)\\b`,
  "iu",
);
const ON_THE_MACHINE =
  /\b(?:files?|folders?|director(?:y|ies)|repo(?:sitory)?|project|scripts?|skills?|packages?|code(?:base)?|config|tests?|branch|app|server|terminal|desktop)\b|\b[\w-]+\.(?:json|[cm]?[jt]sx?|py|md|txt|csv|ya?ml|toml|sh|html|css|env|swift|rs|go)\b|(?:^|\s)(?:~|\.{1,2})?\/[\w.-]+/iu;

export function isActionRequest(message: string): boolean {
  const text = withoutSharedPage(message).trim();
  if (FOLLOW_UP.test(text)) return true;
  const aroundLinks = text.replace(URL_PATTERN, "");
  if (aroundLinks !== text && aroundLinks.length <= LINK_REQUEST_MAX_CHARS) return true;
  if (TEXT_ONLY.test(text)) return false;
  return text
    .slice(0, HEAD_CHARS)
    .split(/(?<=[.!?])\s+|\n+/u)
    .some(
      (sentence) =>
        COMMAND.test(sentence) ||
        TOOL_COMMAND.test(sentence) ||
        (CHANGE.test(sentence) && ON_THE_MACHINE.test(sentence)),
    );
}
