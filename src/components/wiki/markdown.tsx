"use client";

import { useMemo } from "react";
import { renderRichText } from "@/lib/rich-text";
import { linkifyTicketKeys } from "@/lib/wiki/linkify";

/** Wiki markdown: sanitized by renderRichText (DOMPurify), then ABC-123 keys become ticket links. */
export function Markdown({ source, projectKeys, className }: { source: string; projectKeys?: Set<string>; className?: string }) {
  const html = useMemo(() => linkifyTicketKeys(renderRichText(source), projectKeys), [source, projectKeys]);
  return (
    <div
      data-testid="wiki-body"
      className={"wiki-md max-w-none text-sm leading-relaxed [&_a]:text-primary [&_a]:underline [&_blockquote]:border-l-4 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_h1]:mb-2 [&_h1]:mt-4 [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:mb-2 [&_h2]:mt-4 [&_h2]:text-lg [&_h2]:font-bold [&_h3]:mt-3 [&_h3]:font-semibold [&_li]:ml-5 [&_ol]:list-decimal [&_p]:my-2 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_table]:my-2 [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:px-2 [&_th]:py-1 [&_ul]:list-disc " + (className ?? "")}
      // safe: renderRichText sanitizes; linkify only adds anchors built from plain text
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
