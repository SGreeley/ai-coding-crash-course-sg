import { marked, type MarkedToken, type Token } from "marked";
import { Fragment, type ReactNode } from "react";

function safeLink(href: string) {
  if (/[\u0000-\u0020\u007f\\]/.test(href)) return undefined;
  if (/^(https?:\/\/|mailto:)/i.test(href)) return href;
  if (/^\/(?!\/)|^#/.test(href)) return href;
}

function renderTokens(tokens: Token[]): ReactNode {
  return tokens.map((token, index) => (
    <Fragment key={index}>{renderToken(token as MarkedToken)}</Fragment>
  ));
}

function renderToken(token: MarkedToken): ReactNode {
  switch (token.type) {
    case "paragraph":
      return <p>{renderTokens(token.tokens)}</p>;
    case "heading":
      // Comment authors cannot change the surrounding page's heading outline.
      return (
        <p>
          <strong>{renderTokens(token.tokens)}</strong>
        </p>
      );
    case "blockquote":
      return <blockquote>{renderTokens(token.tokens)}</blockquote>;
    case "list": {
      const items = token.items.map((item, index) => (
        <li key={index}>{renderTokens(item.tokens)}</li>
      ));
      return token.ordered ? (
        <ol start={Number(token.start)}>{items}</ol>
      ) : (
        <ul>{items}</ul>
      );
    }
    case "strong":
      return <strong>{renderTokens(token.tokens)}</strong>;
    case "em":
      return <em>{renderTokens(token.tokens)}</em>;
    case "del":
      return <del>{renderTokens(token.tokens)}</del>;
    case "code":
      return (
        <pre className="whitespace-pre-wrap">
          <code>{token.text}</code>
        </pre>
      );
    case "codespan":
      return <code>{token.text}</code>;
    case "link": {
      const href = safeLink(token.href);
      const content = renderTokens(token.tokens);
      return href ? <a href={href}>{content}</a> : content;
    }
    case "image":
      return token.text;
    case "br":
      return <br />;
    case "hr":
      return <hr />;
    case "text":
      return token.tokens ? renderTokens(token.tokens) : token.text;
    case "html":
    case "escape":
      return token.text;
    case "space":
    case "def":
      return null;
    default:
      return token.raw;
  }
}

export function RatingCommentMarkdown({ body }: { body: string }) {
  return (
    <div className="prose prose-sm dark:prose-invert max-w-none wrap-anywhere">
      {renderTokens(marked.lexer(body, { gfm: true, breaks: true }))}
    </div>
  );
}
