/** The messages between the service worker and the page script. */
import type { AgentBrowserPageResult, AgentBrowserRefusal } from "@t3tools/contracts";

export type PageAction =
  | { readonly type: "read"; readonly offset: number }
  | { readonly type: "click"; readonly ref: number }
  | { readonly type: "type"; readonly ref: number; readonly text: string; readonly submit: boolean }
  | { readonly type: "select"; readonly ref: number; readonly value: string }
  | { readonly type: "scroll"; readonly ref: number | undefined; readonly direction: "up" | "down" }
  | {
      readonly type: "upload";
      readonly ref: number;
      readonly file: { readonly name: string; readonly mimeType: string; readonly base64: string };
    }
  | { readonly type: "hasText"; readonly text: string }
  | { readonly type: "holdsSecret" }
  | {
      readonly type: "banner";
      readonly state: "controlling" | "waiting" | "off";
      readonly title: string;
    };

export type PageOutcome =
  | { readonly ok: true; readonly result: AgentBrowserPageResult }
  | { readonly ok: false; readonly reason: AgentBrowserRefusal; readonly message: string };
