import React from "react";

/**
 * Renders the markdown that agents actually write — headings, lists, quotes, code fences, bold,
 * italics, inline code and http(s) links — as plain React nodes. Everything is emitted as text
 * nodes, so model output can never inject markup.
 */

type Block =
  | { kind: "p"; text: string }
  | { kind: "h"; level: 1 | 2 | 3; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[] }
  | { kind: "quote"; lines: string[] }
  | { kind: "code"; lang: string; code: string }
  | { kind: "hr" };

const FENCE = /^```([\w+-]*)\s*$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const RULE = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;

/** Splits a flat list of lines into the blocks a chat message needs. */
function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let quote: string[] = [];

  const closeParagraph = () => {
    if (paragraph.length) blocks.push({ kind: "p", text: paragraph.join(" ") });
    paragraph = [];
  };
  const closeList = () => {
    if (list) blocks.push(list.ordered ? { kind: "ol", items: list.items } : { kind: "ul", items: list.items });
    list = null;
  };
  const closeQuote = () => {
    if (quote.length) blocks.push({ kind: "quote", lines: quote });
    quote = [];
  };
  const closeAll = () => {
    closeParagraph();
    closeList();
    closeQuote();
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = FENCE.exec(line);
    if (fence) {
      closeAll();
      const code: string[] = [];
      let closed = false;
      for (i = i + 1; i < lines.length; i++) {
        if (FENCE.test(lines[i])) {
          closed = true;
          break;
        }
        code.push(lines[i]);
      }
      if (!closed) i = lines.length - 1;
      blocks.push({ kind: "code", lang: fence[1], code: code.join("\n") });
      continue;
    }
    if (!line.trim()) {
      closeAll();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      closeAll();
      blocks.push({ kind: "h", level: Math.min(heading[1].length, 3) as 1 | 2 | 3, text: heading[2] });
      continue;
    }
    if (RULE.test(line)) {
      closeAll();
      blocks.push({ kind: "hr" });
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet) {
      closeParagraph();
      closeQuote();
      if (!list || list.ordered) {
        if (list) blocks.push({ kind: "ol", items: list.items });
        list = { ordered: false, items: [] };
      }
      list.items.push(bullet[1]);
      continue;
    }
    const numbered = NUMBERED.exec(line);
    if (numbered) {
      closeParagraph();
      closeQuote();
      if (!list || !list.ordered) {
        if (list) blocks.push({ kind: "ul", items: list.items });
        list = { ordered: true, items: [] };
      }
      list.items.push(numbered[1]);
      continue;
    }
    const quoteLine = /^\s*>\s?(.*)$/.exec(line);
    if (quoteLine) {
      closeParagraph();
      closeList();
      quote.push(quoteLine[1]);
      continue;
    }
    // Continuation lines fold into whatever is open; lists absorb lazy text and sub-items.
    if (list) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
      continue;
    }
    if (quote.length) {
      quote[quote.length - 1] += ` ${line.trim()}`;
      continue;
    }
    paragraph.push(line.trim());
  }
  closeAll();
  return blocks;
}

const INLINE = /(\*\*[^*\n]+?\*\*|__[^_\n]+?__|`[^`\n]+?`|\[[^\]\n]+?\]\(https?:\/\/[^)\s]+?\)|(?<![*\w])\*[^*\n]+?\*(?!\*))/g;

/** One inline token: emphasis, code or a link. */
function renderToken(token: string, key: string): React.ReactNode {
  if (token.startsWith("**") && token.endsWith("**")) {
    return <strong key={key}>{token.slice(2, -2)}</strong>;
  }
  if (token.startsWith("__") && token.endsWith("__")) {
    return <strong key={key}>{token.slice(2, -2)}</strong>;
  }
  if (token.startsWith("`") && token.endsWith("`")) {
    return <code key={key}>{token.slice(1, -1)}</code>;
  }
  const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(token);
  if (link) {
    return (
      <a key={key} href={link[2]} target="_blank" rel="noopener noreferrer">
        {link[1]}
      </a>
    );
  }
  if (token.startsWith("*") && token.endsWith("*")) {
    return <em key={key}>{token.slice(1, -1)}</em>;
  }
  return token;
}

function renderInline(text: string, prefix: string): React.ReactNode[] {
  return text.split(INLINE).map((part, index) =>
    index % 2 === 1 ? renderToken(part, `${prefix}-${index}`) : part,
  );
}

export interface MessageContentProps {
  content: string;
  className?: string;
}

export const MessageContent: React.FC<MessageContentProps> = React.memo(({ content, className }) => {
  const blocks = parseBlocks(content);
  return (
    <div className={className ?? "msg-content"}>
      {blocks.map((block, index) => {
        const key = `b${index}`;
        switch (block.kind) {
          case "h": {
            const Tag = (`h${block.level}` as "h1" | "h2" | "h3");
            return <Tag key={key}>{renderInline(block.text, key)}</Tag>;
          }
          case "ul":
            return (
              <ul key={key}>
                {block.items.map((item, i) => (
                  <li key={i}>{renderInline(item, `${key}-${i}`)}</li>
                ))}
              </ul>
            );
          case "ol":
            return (
              <ol key={key}>
                {block.items.map((item, i) => (
                  <li key={i}>{renderInline(item, `${key}-${i}`)}</li>
                ))}
              </ol>
            );
          case "quote":
            return (
              <blockquote key={key}>
                {block.lines.map((line, i) => (
                  <p key={i}>{renderInline(line, `${key}-${i}`)}</p>
                ))}
              </blockquote>
            );
          case "code":
            return (
              <pre key={key}>
                <code>{block.code}</code>
              </pre>
            );
          case "hr":
            return <hr key={key} />;
          default:
            return <p key={key}>{renderInline(block.text, key)}</p>;
        }
      })}
    </div>
  );
});

export default MessageContent;
