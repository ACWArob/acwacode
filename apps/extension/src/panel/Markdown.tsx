import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const WEB = /^(?:https?|mailto):/i;

const components: Components = {
  a: ({ href, children }) =>
    href && WEB.test(href) ? (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  // An image would load from wherever the agent's text says as soon as it showed, so it is a link.
  img: ({ src, alt }) =>
    typeof src === "string" && WEB.test(src) ? (
      <a href={src} target="_blank" rel="noreferrer">
        {alt || "image"}
      </a>
    ) : (
      <span>{alt}</span>
    ),
};

const plugins = [remarkGfm];

/** Memoized, so a streaming reply reparses only itself. */
export const Markdown = memo(function Markdown({ text }: { readonly text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={plugins} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
