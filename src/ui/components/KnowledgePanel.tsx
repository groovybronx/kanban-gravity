import { useEffect, useMemo, useState } from "react";
import { getDecisionGraphChain } from "../../shared/knowledgeSearch.js";
import type {
  Board,
  Decision,
  DecisionStatus,
  KnowledgeCategory,
} from "../../shared/types.js";
import type { ProposeDecisionInput } from "../hooks/useKanbanApp.js";
import { formatRelativeTime } from "../theme.js";

const KNOWLEDGE_CATEGORIES: KnowledgeCategory[] = [
  "goals",
  "requirements",
  "constraints",
  "architecture",
  "conventions",
];

function renderDecisionDiff(before: Decision, after: Decision) {
  const beforeTags = before.tags.join(", ") || "(none)";
  const afterTags = after.tags.join(", ") || "(none)";
  return (
    <div
      key={`${before.id}->${after.id}`}
      className="kg-muted"
      style={{ marginTop: 8, fontSize: 12 }}
    >
      <div>
        <strong>Edge:</strong> {before.id} → {after.id}
      </div>
      <div>
        <strong>Title:</strong> {before.title} → {after.title}
      </div>
      {(before.category || after.category) && (
        <div>
          <strong>Category:</strong> {before.category ?? "none"} →{" "}
          {after.category ?? "none"}
        </div>
      )}
      {before.description !== after.description && (
        <div>
          <strong>Description:</strong> {before.description || "(empty)"} →{" "}
          {after.description || "(empty)"}
        </div>
      )}
      {before.rationale !== after.rationale && (
        <div>
          <strong>Rationale:</strong> {before.rationale || "(empty)"} →{" "}
          {after.rationale || "(empty)"}
        </div>
      )}
      {beforeTags !== afterTags && (
        <div>
          <strong>Tags:</strong> {beforeTags} → {afterTags}
        </div>
      )}
    </div>
  );
}

export interface KnowledgePanelProps {
  board: Board;
  isMutating: boolean;
  focusedDecisionId?: string | null;
  onSelectCard: (cardId: string) => void;
  onProposeDecision: (input: ProposeDecisionInput) => Promise<unknown>;
  onApproveDecision: (decisionId: string) => Promise<unknown>;
  onRejectDecision: (decisionId: string) => Promise<unknown>;
  onSupersedeDecision: (
    decisionId: string,
    supersededById: string,
  ) => Promise<unknown>;
}

type DecisionFilter = "all" | DecisionStatus;

const DECISION_BADGE: Record<
  DecisionStatus,
  { label: string; chipClass: string }
> = {
  proposed: { label: "Proposed", chipClass: "chip-amber" },
  approved: { label: "Approved", chipClass: "chip-emerald" },
  rejected: { label: "Rejected", chipClass: "chip-rose" },
  superseded: { label: "Superseded", chipClass: "chip-slate" },
};

export function KnowledgePanel({
  board,
  isMutating,
  focusedDecisionId,
  onSelectCard,
  onProposeDecision,
  onApproveDecision,
  onRejectDecision,
  onSupersedeDecision,
}: KnowledgePanelProps) {
  const [statusFilter, setStatusFilter] = useState<DecisionFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<
    "all" | KnowledgeCategory
  >("all");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (focusedDecisionId) {
      setStatusFilter("all");
      setCategoryFilter("all");
      setQuery(focusedDecisionId);
    }
  }, [focusedDecisionId]);
  const [showProposeForm, setShowProposeForm] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [rationale, setRationale] = useState("");
  const [category, setCategory] = useState<"" | KnowledgeCategory>("");
  const [tagsText, setTagsText] = useState("");
  const [supersedingId, setSupersedingId] = useState<string | null>(null);
  const [confirmRejectId, setConfirmRejectId] = useState<string | null>(null);
  const [replacementId, setReplacementId] = useState<string>("");
  const [expandedChainId, setExpandedChainId] = useState<string | null>(null);

  const counts = useMemo(() => {
    const map: Record<DecisionFilter, number> = {
      all: board.decisions.length,
      proposed: 0,
      approved: 0,
      rejected: 0,
      superseded: 0,
    };
    for (const d of board.decisions) {
      map[d.status] += 1;
    }
    return map;
  }, [board.decisions]);

  const decisionById = useMemo(() => {
    const map = new Map<string, Decision>();
    for (const d of board.decisions) {
      map.set(d.id, d);
    }
    return map;
  }, [board.decisions]);

  const normalizedQuery = query.trim().toLowerCase();

  const visibleDecisions = useMemo(() => {
    return board.decisions
      .filter((d) => statusFilter === "all" || d.status === statusFilter)
      .filter((d) => categoryFilter === "all" || d.category === categoryFilter)
      .filter((d) => {
        if (!normalizedQuery) return true;
        return [
          d.id,
          d.title,
          d.description,
          d.rationale,
          d.category ?? "",
          ...d.tags,
        ]
          .join(" ")
          .toLowerCase()
          .includes(normalizedQuery);
      })
      .sort((a, b) => {
        // Proposed first, then approved, then updatedAt desc
        const rank = (s: DecisionStatus) =>
          s === "proposed"
            ? 0
            : s === "approved"
              ? 1
              : s === "rejected"
                ? 2
                : 3;
        const diff = rank(a.status) - rank(b.status);
        if (diff !== 0) return diff;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [board.decisions, statusFilter, categoryFilter, normalizedQuery]);

  const pinnedNotes = useMemo(
    () =>
      board.cards
        .filter(
          (c) =>
            c.type === "note" &&
            c.archivedAt === null &&
            (c.pinned || c.favorite),
        )
        .filter((c) => {
          if (!normalizedQuery) return true;
          return [c.id, c.title, c.description, c.notes, ...c.tags]
            .join(" ")
            .toLowerCase()
            .includes(normalizedQuery);
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [board.cards, normalizedQuery],
  );

  const handlePropose = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return;
    const tags = tagsText
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const res = await onProposeDecision({
      title: trimmedTitle,
      description: description.trim(),
      rationale: rationale.trim(),
      category: category || null,
      tags,
    });
    if (res) {
      setTitle("");
      setDescription("");
      setRationale("");
      setCategory("");
      setTagsText("");
      setShowProposeForm(false);
    }
  };

  const handleConfirmSupersede = async (decisionId: string) => {
    if (!replacementId) return;
    const res = await onSupersedeDecision(decisionId, replacementId);
    if (res) {
      setSupersedingId(null);
      setReplacementId("");
    }
  };

  return (
    <div className="kg-knowledge-panel">
      {/* Decisions Header & Controls */}
      <div className="kg-section-head">
        <div>
          <h3 className="kg-section-title">Project Decisions</h3>
          <span className="kg-section-meta">
            Agent proposals stay Proposed until explicitly approved by you
          </span>
        </div>
        <button
          type="button"
          className="kg-btn kg-btn-primary kg-btn-sm"
          onClick={() => setShowProposeForm((prev) => !prev)}
        >
          {showProposeForm ? "Cancel" : "+ Propose decision"}
        </button>
      </div>

      {showProposeForm && (
        <form className="kg-glass kg-decision-form" onSubmit={handlePropose}>
          <div className="kg-field">
            <label className="kg-label" htmlFor="kg-dec-title">
              Decision title
            </label>
            <input
              id="kg-dec-title"
              className="kg-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Use atomic JSON persistence for V1"
              required
            />
          </div>
          <div className="kg-grid-2">
            <div className="kg-field">
              <label className="kg-label" htmlFor="kg-dec-desc">
                Description
              </label>
              <textarea
                id="kg-dec-desc"
                className="kg-textarea"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What is being decided?"
              />
            </div>
            <div className="kg-field">
              <label className="kg-label" htmlFor="kg-dec-rationale">
                Rationale
              </label>
              <textarea
                id="kg-dec-rationale"
                className="kg-textarea"
                rows={2}
                value={rationale}
                onChange={(e) => setRationale(e.target.value)}
                placeholder="Why this choice over alternatives?"
              />
            </div>
          </div>
          <div className="kg-grid-2">
            <div className="kg-field">
              <label className="kg-label" htmlFor="kg-dec-category">
                Category
              </label>
              <select
                id="kg-dec-category"
                className="kg-form-select"
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as "" | KnowledgeCategory)
                }
              >
                <option value="">Uncategorized</option>
                {KNOWLEDGE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div className="kg-field">
              <label className="kg-label" htmlFor="kg-dec-tags">
                Tags (comma-separated)
              </label>
              <input
                id="kg-dec-tags"
                className="kg-input"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="architecture, persistence"
              />
            </div>
          </div>
          <div className="kg-queue-form-actions">
            <button
              type="submit"
              className="kg-btn kg-btn-primary kg-btn-sm"
              disabled={isMutating || !title.trim()}
            >
              Create proposal
            </button>
          </div>
        </form>
      )}

      <div className="kg-filter-bar">
        {(
          ["all", "proposed", "approved", "rejected", "superseded"] as const
        ).map((status) => (
          <button
            key={status}
            type="button"
            className={`kg-filter-pill ${statusFilter === status ? "active" : ""}`}
            onClick={() => setStatusFilter(status)}
          >
            {status === "all" ? "All" : DECISION_BADGE[status].label}
            <span className="kg-tab-count">{counts[status]}</span>
          </button>
        ))}
        <select
          className="kg-form-select kg-btn-sm"
          aria-label="Filter by knowledge category"
          value={categoryFilter}
          onChange={(e) =>
            setCategoryFilter(e.target.value as "all" | KnowledgeCategory)
          }
        >
          <option value="all">All categories</option>
          {KNOWLEDGE_CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
        <input
          className="kg-input kg-filter-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search decisions & pinned notes…"
          aria-label="Search project knowledge"
        />
      </div>

      {visibleDecisions.length === 0 ? (
        <div className="kg-glass kg-center-state">
          No decisions match the current filter.
        </div>
      ) : (
        <div className="kg-list">
          {visibleDecisions.map((decision) => {
            const badge = DECISION_BADGE[decision.status];
            const replacement = decision.supersededById
              ? decisionById.get(decision.supersededById)
              : null;
            const candidateReplacements = board.decisions.filter(
              (d) => d.id !== decision.id && d.status === "approved",
            );
            const isSuperseding = supersedingId === decision.id;

            return (
              <article
                key={decision.id}
                className={`kg-glass kg-decision-card kg-decision-${decision.status}`}
              >
                <div className="kg-card-top">
                  <div className="kg-card-badges">
                    <span className={`chip ${badge.chipClass}`}>
                      {badge.label}
                    </span>
                    {decision.category && (
                      <span className="chip chip-violet">
                        {decision.category}
                      </span>
                    )}
                    <span className="chip chip-mono chip-slate">
                      {decision.id}
                    </span>
                    <span className="kg-muted">
                      Proposed by <strong>{decision.proposedBy}</strong>
                    </span>
                    {decision.approvedBy && (
                      <span className="kg-muted">
                        · Approved by <strong>{decision.approvedBy}</strong>
                      </span>
                    )}
                  </div>

                  <div className="kg-card-moves">
                    {decision.status === "proposed" && (
                      <>
                        <button
                          type="button"
                          className="kg-btn kg-btn-primary kg-btn-sm"
                          disabled={isMutating}
                          onClick={() => onApproveDecision(decision.id)}
                        >
                          Approve
                        </button>
                        {confirmRejectId === decision.id ? (
                          <>
                            <button
                              type="button"
                              className="kg-btn kg-btn-danger kg-btn-sm"
                              disabled={isMutating}
                              onClick={() => {
                                setConfirmRejectId(null);
                                void onRejectDecision(decision.id);
                              }}
                            >
                              Confirm reject
                            </button>
                            <button
                              type="button"
                              className="kg-btn kg-btn-sm"
                              disabled={isMutating}
                              onClick={() => setConfirmRejectId(null)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="kg-btn kg-btn-danger kg-btn-sm"
                            disabled={isMutating}
                            onClick={() => setConfirmRejectId(decision.id)}
                          >
                            Reject
                          </button>
                        )}
                      </>
                    )}
                    {decision.status === "approved" &&
                      candidateReplacements.length > 0 && (
                        <button
                          type="button"
                          className="kg-btn kg-btn-sm"
                          disabled={isMutating}
                          onClick={() => {
                            if (isSuperseding) {
                              setSupersedingId(null);
                              setReplacementId("");
                            } else {
                              setSupersedingId(decision.id);
                              setReplacementId(
                                candidateReplacements[0]?.id ?? "",
                              );
                            }
                          }}
                        >
                          {isSuperseding ? "Cancel" : "Supersede"}
                        </button>
                      )}
                  </div>
                </div>

                <h4 className="kg-card-title">{decision.title}</h4>
                {decision.description && (
                  <p className="kg-message-body">{decision.description}</p>
                )}
                {decision.rationale && (
                  <p className="kg-decision-rationale">
                    <strong>Rationale:</strong> {decision.rationale}
                  </p>
                )}

                {decision.supersededById && (
                  <p className="kg-muted">
                    Superseded by{" "}
                    <span className="chip chip-mono chip-slate">
                      {decision.supersededById}
                    </span>
                    {replacement ? ` — ${replacement.title}` : ""}
                  </p>
                )}

                {(() => {
                  const chainInfo = getDecisionGraphChain(
                    board.decisions,
                    decision.id,
                  );
                  if (chainInfo.nodes.length <= 1 && !chainInfo.hasCycle) {
                    return null;
                  }
                  const isExpanded = expandedChainId === decision.id;
                  const directIncoming = chainInfo.predecessors.filter(
                    (p) => p.supersededById === decision.id,
                  );
                  return (
                    <div style={{ marginTop: 6 }}>
                      <button
                        type="button"
                        className="kg-btn kg-btn-sm"
                        onClick={() =>
                          setExpandedChainId(isExpanded ? null : decision.id)
                        }
                      >
                        {isExpanded
                          ? "Hide chain & diff"
                          : `History (${chainInfo.nodes.length}) & diff`}
                      </button>
                      {isExpanded && (
                        <div
                          className="kg-glass"
                          style={{ marginTop: 8, padding: 10 }}
                        >
                          <div
                            className="kg-card-badges"
                            style={{ flexWrap: "wrap", gap: 6 }}
                          >
                            {chainInfo.nodes.map((node) => (
                              <span
                                key={node.id}
                                className="chip chip-mono chip-slate"
                              >
                                {node.id} ({node.status})
                                {node.supersededById
                                  ? ` → ${node.supersededById}`
                                  : ""}
                              </span>
                            ))}
                            {chainInfo.hasCycle && (
                              <span className="chip chip-amber">
                                Cycle detected
                              </span>
                            )}
                          </div>
                          {directIncoming.map((prev) =>
                            renderDecisionDiff(prev, decision),
                          )}
                          {replacement &&
                            renderDecisionDiff(decision, replacement)}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {isSuperseding && (
                  <div className="kg-convert-form">
                    <select
                      className="kg-form-select"
                      aria-label="Replacement decision"
                      value={replacementId}
                      onChange={(e) => setReplacementId(e.target.value)}
                    >
                      {candidateReplacements.map((cand) => (
                        <option key={cand.id} value={cand.id}>
                          {cand.id} ({cand.status}) — {cand.title}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="kg-btn kg-btn-primary kg-btn-sm"
                      disabled={isMutating || !replacementId}
                      onClick={() => handleConfirmSupersede(decision.id)}
                    >
                      Confirm supersede
                    </button>
                  </div>
                )}

                <div className="kg-card-footer">
                  <div className="kg-card-badges">
                    {decision.tags.map((tag) => (
                      <span key={tag} className="chip chip-slate">
                        #{tag}
                      </span>
                    ))}
                  </div>
                  <span className="kg-muted">
                    Updated {formatRelativeTime(decision.updatedAt)}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Durable Pinned/Favorite Notes */}
      <div className="kg-section-head kg-knowledge-subhead">
        <div>
          <h3 className="kg-section-title">Durable Reference Notes</h3>
          <span className="kg-section-meta">
            Pinned or favorite notes kept as durable project context
          </span>
        </div>
        <span className="kg-section-meta">{pinnedNotes.length}</span>
      </div>

      {pinnedNotes.length === 0 ? (
        <div className="kg-glass kg-center-state">
          Pin or favorite a Note card to surface it here as durable project
          knowledge.
        </div>
      ) : (
        <div className="kg-library">
          {pinnedNotes.map((note) => (
            <article key={note.id} className="kg-card">
              <div className="kg-card-top">
                <div className="kg-card-badges">
                  <span className="chip chip-mono chip-slate">{note.id}</span>
                  {note.pinned && (
                    <span className="chip chip-cyan">Pinned</span>
                  )}
                  {note.favorite && (
                    <span className="chip chip-amber">Favorite</span>
                  )}
                </div>
                <button
                  type="button"
                  className="kg-btn kg-btn-sm"
                  onClick={() => onSelectCard(note.id)}
                >
                  Open
                </button>
              </div>
              <h4 className="kg-card-title">{note.title}</h4>
              {note.description && (
                <p className="kg-card-desc">{note.description}</p>
              )}
              <div className="kg-card-footer">
                <div className="kg-card-badges">
                  {note.tags.map((tag) => (
                    <span key={tag} className="chip chip-slate">
                      #{tag}
                    </span>
                  ))}
                </div>
                <span className="kg-muted">
                  {formatRelativeTime(note.updatedAt)}
                </span>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
