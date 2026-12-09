import { describe, expect, it } from "vitest";
import { createDefaultColumns } from "../src/server/seedDefaults.js";
import {
  CardSchema,
  KanbanViewPayloadSchema,
  type Card,
  type KanbanViewPayload,
} from "../src/shared/types.js";
import {
  buildPartialCardUpdate,
  createInitialCardDraft,
  mergeCardDraftWithRemote,
  type CardDraftField,
} from "../src/ui/components/CardModal.js";
import { runGuardedFocusRefresh } from "../src/ui/hooks/useKanbanApp.js";

function makeView(boardId: string, boardName: string): KanbanViewPayload {
  const now = "2026-12-09T04:00:00.000Z";
  return KanbanViewPayloadSchema.parse({
    activeBoardId: boardId,
    boards: [
      {
        id: boardId,
        name: boardName,
        description: "",
        workspacePath: null,
        columnCount: 7,
        cardCount: 0,
        updatedAt: now,
      },
    ],
    board: {
      id: boardId,
      name: boardName,
      description: "",
      workspacePath: null,
      keyPrefix: "DDD",
      nextCardNumber: 1,
      status: "active",
      columns: createDefaultColumns(),
      cards: [],
      actionHistory: [],
      conversations: [],
      messages: [],
      pendingInstructions: [],
      decisions: [],
      agentRuns: [],
      activityEvents: [],
      createdAt: now,
      updatedAt: now,
    },
  });
}

function makeCard(overrides: Partial<Card> = {}): Card {
  const now = "2026-12-09T04:00:00.000Z";
  return CardSchema.parse({
    id: "DDD-99",
    type: "idea",
    columnId: "backlog",
    order: 0,
    title: "Original title",
    description: "Original description",
    priority: "medium",
    tags: ["ui"],
    notes: "Original notes",
    ideaStatus: "exploring",
    pinned: false,
    favorite: false,
    blocked: false,
    blockerReason: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

describe("DDD-46 code review fixes: focus refresh & partial CardModal drafts", () => {
  it("ignores deferred focus refresh success and error after a board switch", async () => {
    let activeBoardId = "board-a";
    let generation = 1;
    let committedView: KanbanViewPayload | null = null;
    let errorBanner: string | null = null;

    let resolvePending!: (value: {
      content: { type: "text"; text: string }[];
      structuredContent: KanbanViewPayload;
    }) => void;

    const refreshPromise = runGuardedFocusRefresh(
      () =>
        new Promise((resolve) => {
          resolvePending = resolve;
        }),
      {
        getActiveBoardId: () => activeBoardId,
        getGeneration: () => generation,
        commitRefreshView: (payload) => {
          committedView = payload;
        },
        setErrorMessage: (msg) => {
          errorBanner = msg;
        },
      },
    );

    // User switches to board-b before board-a refresh resolves
    activeBoardId = "board-b";
    generation += 1;

    resolvePending({
      content: [{ type: "text", text: "ok" }],
      structuredContent: makeView("board-a", "Board A"),
    });

    const applied = await refreshPromise;
    expect(applied).toBe(false);
    expect(committedView).toBeNull();
    expect(errorBanner).toBeNull();

    // Also ignore errors from a superseded refresh after board switch
    let rejectPending!: (err: Error) => void;
    const errorRefreshPromise = runGuardedFocusRefresh(
      () =>
        new Promise((_, reject) => {
          rejectPending = reject;
        }),
      {
        getActiveBoardId: () => activeBoardId,
        getGeneration: () => generation,
        commitRefreshView: (payload) => {
          committedView = payload;
        },
        setErrorMessage: (msg) => {
          errorBanner = msg;
        },
      },
    );

    activeBoardId = "board-c";
    generation += 1;
    rejectPending(new Error("stale network failure"));

    const errApplied = await errorRefreshPromise;
    expect(errApplied).toBe(false);
    expect(errorBanner).toBeNull();
  });

  it("ignores deferred focus refresh after a same-board save and preserves error banner on current refresh", async () => {
    const activeBoardId = "board-a";
    let generation = 1;
    let committedView: KanbanViewPayload | null = makeView(
      "board-a",
      "Initial",
    );
    let errorBanner: string | null = "Existing user error";

    let resolveStale!: (value: {
      content: { type: "text"; text: string }[];
      structuredContent: KanbanViewPayload;
    }) => void;

    const staleRefresh = runGuardedFocusRefresh(
      () =>
        new Promise((resolve) => {
          resolveStale = resolve;
        }),
      {
        getActiveBoardId: () => activeBoardId,
        getGeneration: () => generation,
        commitRefreshView: (payload) => {
          committedView = payload;
        },
        setErrorMessage: (msg) => {
          errorBanner = msg;
        },
      },
    );

    // Same-board card save commits a newer snapshot and bumps generation
    generation += 1;
    committedView = makeView("board-a", "After Card Save");

    resolveStale({
      content: [{ type: "text", text: "stale" }],
      structuredContent: makeView("board-a", "Stale Snapshot"),
    });

    expect(await staleRefresh).toBe(false);
    expect(committedView?.board.name).toBe("After Card Save");

    // A current refresh updates the view while preserving the existing error banner
    const currentRefresh = await runGuardedFocusRefresh(
      async () => ({
        content: [{ type: "text", text: "fresh" }],
        structuredContent: makeView("board-a", "Fresh Snapshot"),
      }),
      {
        getActiveBoardId: () => activeBoardId,
        getGeneration: () => generation,
        commitRefreshView: (payload) => {
          committedView = payload;
        },
        setErrorMessage: (msg) => {
          errorBanner = msg;
        },
      },
    );

    expect(currentRefresh).toBe(true);
    expect(committedView?.board.name).toBe("Fresh Snapshot");
    expect(errorBanner).toBe("Existing user error");
  });

  it("syncs untouched fields on remote pin/conversion and submits only dirty fields", () => {
    const initialCard = makeCard({
      type: "idea",
      pinned: false,
      notes: "Initial notes",
    });
    const draft = createInitialCardDraft(initialCard);
    const dirtyFields = new Set<CardDraftField>(["notes"]);
    const editedDraft = { ...draft, notes: "User edited notes" };

    // Concurrent remote pin + conversion to task
    const remoteUpdated = makeCard({
      type: "task",
      pinned: true,
      ideaStatus: "converted",
      notes: "Initial notes",
      title: "Converted task title",
    });

    const merged = mergeCardDraftWithRemote(
      editedDraft,
      remoteUpdated,
      dirtyFields,
    );
    expect(merged.notes).toBe("User edited notes");
    expect(merged.pinned).toBe(true);
    expect(merged.title).toBe("Converted task title");

    // Saving submits ONLY { cardId, notes } and does not revert pinned or ideaStatus
    const partialPayload = buildPartialCardUpdate(
      remoteUpdated,
      merged,
      dirtyFields,
    );
    expect(partialPayload).toEqual({
      cardId: "DDD-99",
      notes: "User edited notes",
    });
  });

  it("treats blocked status and blockerReason as a single dirty unit", () => {
    const task = makeCard({
      type: "task",
      blocked: false,
      blockerReason: null,
    });
    const draft = createInitialCardDraft(task);
    const dirtyFields = new Set<CardDraftField>(["blockedUnit"]);
    const editedDraft = {
      ...draft,
      blocked: true,
      blockerReason: "Waiting for API",
    };

    const remoteRefresh = makeCard({
      type: "task",
      blocked: false,
      blockerReason: null,
      title: "Updated remotely",
    });

    const merged = mergeCardDraftWithRemote(
      editedDraft,
      remoteRefresh,
      dirtyFields,
    );
    expect(merged.title).toBe("Updated remotely");
    expect(merged.blocked).toBe(true);
    expect(merged.blockerReason).toBe("Waiting for API");

    const payload = buildPartialCardUpdate(remoteRefresh, merged, dirtyFields);
    expect(payload).toEqual({
      cardId: "DDD-99",
      blocked: true,
      blockerReason: "Waiting for API",
    });
  });
});
