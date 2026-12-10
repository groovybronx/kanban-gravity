import { useEffect, useState } from "react";
import type { Card, GitWorkspaceStatus } from "../../../shared/types.js";
import type { LinkGitToCardInput } from "../../hooks/useKanbanApp.js";
import { formatRelativeTime } from "../../theme.js";
import { GitBranch } from "lucide-react";

interface CardGitSectionProps {
  card: Card;
  gitStatus?: GitWorkspaceStatus | null;
  isMutating: boolean;
  onLinkGit?: (input: LinkGitToCardInput) => Promise<unknown>;
}

export function CardGitSection({
  card,
  gitStatus,
  isMutating,
  onLinkGit,
}: CardGitSectionProps) {
  const [selectedCommitSha, setSelectedCommitSha] = useState("");

  useEffect(() => {
    setSelectedCommitSha("");
  }, [card.id]);

  if (card.type !== "task") {
    return null;
  }

  return (
    <div className="kg-section">
      <div className="kg-section-head">
        <span className="kg-label">
          Git context ({card.gitCommits.length} commit
          {card.gitCommits.length === 1 ? "" : "s"})
        </span>
        {onLinkGit && gitStatus?.available && (
          <div className="kg-card-moves">
            {gitStatus.branch &&
              gitStatus.branch !== "HEAD (detached)" &&
              card.gitBranch !== gitStatus.branch && (
                <button
                  type="button"
                  className="kg-btn kg-btn-sm"
                  disabled={isMutating}
                  onClick={() =>
                    void onLinkGit({
                      cardId: card.id,
                      linkCurrentBranch: true,
                      expectedBranch: gitStatus.branch,
                      expectedWorkspacePath: gitStatus.workspacePath,
                    })
                  }
                >
                  <GitBranch size={12} strokeWidth={1.75} className="kg-icon" />{" "}
                  Link {gitStatus.branch}
                </button>
              )}
            {gitStatus.modifiedFiles.some(
              (mod) => !card.linkedFiles.includes(mod.path),
            ) && (
              <button
                type="button"
                className="kg-btn kg-btn-sm"
                disabled={isMutating}
                onClick={() =>
                  void onLinkGit({
                    cardId: card.id,
                    linkModifiedFiles: true,
                  })
                }
              >
                + Modified files (
                {
                  gitStatus.modifiedFiles.filter(
                    (mod) => !card.linkedFiles.includes(mod.path),
                  ).length
                }
                )
              </button>
            )}
          </div>
        )}
      </div>

      {card.gitBranch ? (
        <div className="kg-card-badges">
          <span className="chip chip-cyan chip-mono">
            <GitBranch size={12} strokeWidth={1.75} className="kg-icon" />{" "}
            {card.gitBranch}
            {onLinkGit && (
              <button
                type="button"
                className="kg-chip-remove"
                disabled={isMutating}
                onClick={() =>
                  void onLinkGit({
                    cardId: card.id,
                    branch: null,
                  })
                }
                aria-label={`Unlink branch ${card.gitBranch}`}
                title="Unlink branch"
              >
                ×
              </button>
            )}
          </span>
        </div>
      ) : (
        <span className="kg-section-meta">
          No Git branch linked to this task yet.
        </span>
      )}

      {card.gitCommits.length > 0 && (
        <div className="kg-list">
          {card.gitCommits.map((commit) => (
            <div key={commit.sha} className="kg-git-commit-row">
              <span className="kg-git-commit-main">
                <span className="chip chip-mono chip-slate">
                  {commit.shortSha}
                </span>
                <span className="kg-git-subject">{commit.subject}</span>
              </span>
              <span className="kg-git-commit-meta">
                <span className="kg-section-meta">
                  {commit.author ? `${commit.author} · ` : ""}
                  {formatRelativeTime(commit.committedAt)}
                </span>
                {onLinkGit && (
                  <button
                    type="button"
                    className="kg-chip-remove"
                    disabled={isMutating}
                    onClick={() =>
                      void onLinkGit({
                        cardId: card.id,
                        removeCommitShas: [commit.sha],
                      })
                    }
                    aria-label={`Unlink commit ${commit.shortSha}`}
                    title="Unlink commit"
                  >
                    ×
                  </button>
                )}
              </span>
            </div>
          ))}
        </div>
      )}

      {onLinkGit &&
        gitStatus?.available &&
        gitStatus.recentCommits.some(
          (c) => !card.gitCommits.some((linked) => linked.sha === c.sha),
        ) && (
          <div style={{ display: "flex", gap: 6 }}>
            <select
              className="kg-form-select"
              aria-label="Select commit to link"
              value={selectedCommitSha}
              onChange={(e) => setSelectedCommitSha(e.target.value)}
            >
              <option value="">Link recent commit…</option>
              {gitStatus.recentCommits
                .filter(
                  (c) =>
                    !card.gitCommits.some((linked) => linked.sha === c.sha),
                )
                .map((commit) => (
                  <option key={commit.sha} value={commit.sha}>
                    {commit.shortSha} — {commit.subject}
                  </option>
                ))}
            </select>
            <button
              type="button"
              className="kg-btn kg-btn-sm"
              disabled={isMutating || !selectedCommitSha}
              onClick={() => {
                if (!selectedCommitSha) return;
                const sha = selectedCommitSha;
                setSelectedCommitSha("");
                void onLinkGit({
                  cardId: card.id,
                  commitShas: [sha],
                });
              }}
            >
              Link commit
            </button>
          </div>
        )}
    </div>
  );
}
