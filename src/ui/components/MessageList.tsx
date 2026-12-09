import type { ReactNode } from "react";
import type { Message } from "../../shared/types.js";
import { AUTHOR_BADGE, formatRelativeTime } from "../theme.js";

export interface MessageListProps {
  messages: readonly Message[];
  compact?: boolean;
  emptyContent?: ReactNode;
  emptyMessage?: string;
}

export function MessageList({
  messages,
  compact = false,
  emptyContent,
  emptyMessage = "No messages yet.",
}: MessageListProps) {
  if (messages.length === 0) {
    if (emptyContent !== undefined) {
      return <>{emptyContent}</>;
    }
    if (compact) {
      return <span className="kg-section-meta">{emptyMessage}</span>;
    }
    return (
      <div className="kg-message-list">
        <div className="kg-muted kg-empty-inline">{emptyMessage}</div>
      </div>
    );
  }

  return (
    <div
      className={
        compact ? "kg-message-list kg-message-list-compact" : "kg-message-list"
      }
    >
      {messages.map((msg) => {
        const badge = AUTHOR_BADGE[msg.authorType];
        return (
          <article
            key={msg.id}
            className={`kg-message kg-message-${msg.authorType}`}
          >
            <div className="kg-message-meta">
              <span className={`chip ${badge.chipClass}`}>{badge.label}</span>
              <span className="kg-muted">
                {formatRelativeTime(msg.createdAt)}
              </span>
            </div>
            <div className="kg-message-body">{msg.content}</div>
          </article>
        );
      })}
    </div>
  );
}
