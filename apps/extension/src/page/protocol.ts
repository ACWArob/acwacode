/** The messages between the service worker and the page script. */
import type { AgentBrowserPageResult, AgentBrowserRefusal } from "@t3tools/contracts";
import type { SharedPage } from "@t3tools/shared/sharedPage";

export type PageAction =
  /** `shared` is the user's own tab, whose form values are never reported. */
  /** With a `budget`, elements and text come as one page of that size, followed by `offset`. */
  | {
      readonly type: "read";
      readonly offset: number;
      readonly shared?: boolean;
      readonly budget?: number;
    }
  /** The page as a shared tab sends it along with a message. */
  | { readonly type: "share" }
  | { readonly type: "click"; readonly ref: number }
  | { readonly type: "type"; readonly ref: number; readonly text: string; readonly submit: boolean }
  | { readonly type: "select"; readonly ref: number; readonly value: string }
  | { readonly type: "scroll"; readonly ref: number | undefined; readonly direction: "up" | "down" }
  | {
      readonly type: "upload";
      readonly ref: number;
      readonly file: { readonly name: string; readonly mimeType: string; readonly base64: string };
    }
  | { readonly type: "hasText"; readonly text: string; readonly shared?: boolean }
  | { readonly type: "holdsSecret" }
  | {
      readonly type: "banner";
      readonly state: "controlling" | "using" | "waiting" | "off";
      readonly title: string;
    };

export type PageOutcome = (
  | { readonly ok: true; readonly result: AgentBrowserPageResult }
  | { readonly ok: false; readonly reason: AgentBrowserRefusal; readonly message: string }
) & {
  /** The name of the element a click, entry or choice was about, for the user's own log. */
  readonly target?: string;
};

export type { SharedPage };
