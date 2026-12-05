// Injected into controlled tabs; the first copy keeps the element numbers.
import { runPageAction } from "./page/agent.ts";

const scope = globalThis as { kotraiPage?: typeof runPageAction };
scope.kotraiPage ??= runPageAction;
