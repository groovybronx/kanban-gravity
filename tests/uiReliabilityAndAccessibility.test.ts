import { describe, expect, it, vi } from "vitest";
import { createDefaultColumns } from "../src/server/seedDefaults.js";
import {
  KanbanViewPayloadSchema,
  type KanbanViewPayload,
} from "../src/shared/types.js";
import { executeConfirmAction } from "../src/ui/components/ConfirmButton.js";
import {
  acquireBodyScrollLock,
  handleModalKeyDown,
} from "../src/ui/components/ModalShell.js";
import { runGuardedBoardMutation } from "../src/ui/hooks/useMcpHost.js";

function makeView(boardId: string, boardName: string): KanbanViewPayload {
  const now = "2026-12-10T01:00:00.000Z";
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
      keyPrefix: "KBG",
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

function makeMockElement(
  id: string,
  options: { disabled?: boolean; tabIndex?: number } = {},
) {
  const focus = vi.fn();
  const el = {
    id,
    tabIndex: options.tabIndex ?? 0,
    focus,
    hasAttribute: (attr: string) =>
      attr === "disabled" ? Boolean(options.disabled) : false,
    getAttribute: () => null,
    contains: (other: unknown) => other === el,
    querySelectorAll: () => [],
  } as unknown as HTMLElement & { focus: ReturnType<typeof vi.fn> };
  return el;
}

describe("Batch 7 — UI Reliability & Accessibility", () => {
  it("ModalShell handles topmost Escape, Tab/Shift+Tab focus trapping, and nested body scroll lock", () => {
    const firstBtn = makeMockElement("first");
    const lastBtn = makeMockElement("last");
    const modalEl = makeMockElement("modal", { tabIndex: -1 });

    const underlyingBackdrop = {
      id: "backdrop-1",
      contains: () => false,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;

    const topmostBackdrop = {
      id: "backdrop-2",
      contains: (node: unknown) => node === firstBtn || node === lastBtn,
      querySelectorAll: () => ({
        length: 2,
        item: (i: number) => (i === 0 ? firstBtn : lastBtn),
        [Symbol.iterator]: function* () {
          yield firstBtn;
          yield lastBtn;
        },
      }),
    } as unknown as HTMLElement;

    let activeElement: HTMLElement | null = lastBtn;
    const mockDoc = {
      get activeElement() {
        return activeElement;
      },
      body: { style: { overflow: "auto" } },
      querySelectorAll: () => ({
        length: 2,
        item: (i: number) => (i === 0 ? underlyingBackdrop : topmostBackdrop),
      }),
    } as unknown as Document;

    // Underlying modal ignores Escape when nested modal is on top
    const onCloseUnderlying = vi.fn();
    expect(
      handleModalKeyDown(
        {
          key: "Escape",
          shiftKey: false,
          isComposing: false,
          preventDefault: vi.fn(),
        },
        {
          backdrop: underlyingBackdrop,
          modal: modalEl,
          onClose: onCloseUnderlying,
          doc: mockDoc,
        },
      ),
    ).toBe(false);
    expect(onCloseUnderlying).not.toHaveBeenCalled();

    // Topmost modal handles Tab wrap from last -> first
    const tabPrevent = vi.fn();
    expect(
      handleModalKeyDown(
        {
          key: "Tab",
          shiftKey: false,
          isComposing: false,
          preventDefault: tabPrevent,
        },
        {
          backdrop: topmostBackdrop,
          modal: modalEl,
          onClose: vi.fn(),
          doc: mockDoc,
        },
      ),
    ).toBe(true);
    expect(tabPrevent).toHaveBeenCalledTimes(1);
    expect(firstBtn.focus).toHaveBeenCalledTimes(1);

    // Topmost modal handles Shift+Tab wrap from first -> last
    activeElement = firstBtn;
    const shiftTabPrevent = vi.fn();
    expect(
      handleModalKeyDown(
        {
          key: "Tab",
          shiftKey: true,
          isComposing: false,
          preventDefault: shiftTabPrevent,
        },
        {
          backdrop: topmostBackdrop,
          modal: modalEl,
          onClose: vi.fn(),
          doc: mockDoc,
        },
      ),
    ).toBe(true);
    expect(shiftTabPrevent).toHaveBeenCalledTimes(1);
    expect(lastBtn.focus).toHaveBeenCalledTimes(1);

    // Topmost modal closes on Escape (but ignores IME composing)
    const onCloseTopmost = vi.fn();
    expect(
      handleModalKeyDown(
        {
          key: "Escape",
          shiftKey: false,
          isComposing: true,
          preventDefault: vi.fn(),
        },
        {
          backdrop: topmostBackdrop,
          modal: modalEl,
          onClose: onCloseTopmost,
          doc: mockDoc,
        },
      ),
    ).toBe(false);
    expect(
      handleModalKeyDown(
        {
          key: "Escape",
          shiftKey: false,
          isComposing: false,
          preventDefault: vi.fn(),
        },
        {
          backdrop: topmostBackdrop,
          modal: modalEl,
          onClose: onCloseTopmost,
          doc: mockDoc,
        },
      ),
    ).toBe(true);
    expect(onCloseTopmost).toHaveBeenCalledTimes(1);

    // Body scroll lock is ref-counted across nested modals
    const releaseOuter = acquireBodyScrollLock(mockDoc);
    expect(mockDoc.body.style.overflow).toBe("hidden");
    const releaseInner = acquireBodyScrollLock(mockDoc);
    expect(mockDoc.body.style.overflow).toBe("hidden");
    releaseInner();
    expect(mockDoc.body.style.overflow).toBe("hidden");
    releaseOuter();
    expect(mockDoc.body.style.overflow).toBe("auto");
  });

  it("ConfirmButton prevents async double-clicks and keeps usable state on error", async () => {
    let inFlight = false;
    let pending = false;
    let confirming = true;
    let resolveRun!: () => void;

    const onConfirm = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveRun = resolve;
        }),
    );

    const callbacks = {
      isDisabled: () => false,
      isInFlight: () => inFlight,
      setInFlight: (v: boolean) => {
        inFlight = v;
      },
      setPending: (v: boolean) => {
        pending = v;
      },
      setConfirming: (v: boolean) => {
        confirming = v;
      },
    };

    const firstAttempt = executeConfirmAction(onConfirm, callbacks);
    expect(pending).toBe(true);
    expect(inFlight).toBe(true);

    // Rapid second click while first is in flight is ignored
    const secondAttempt = await executeConfirmAction(onConfirm, callbacks);
    expect(secondAttempt).toBe(false);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    resolveRun();
    expect(await firstAttempt).toBe(true);
    expect(pending).toBe(false);
    expect(inFlight).toBe(false);
    expect(confirming).toBe(false);

    // Error recovery: keep confirming=true (usable) and reset pending=false
    confirming = true;
    const failingConfirm = vi.fn(async () => {
      throw new Error("Network failure");
    });
    const failedResult = await executeConfirmAction(failingConfirm, callbacks);
    expect(failedResult).toBe(false);
    expect(confirming).toBe(true);
    expect(pending).toBe(false);
    expect(inFlight).toBe(false);
  });

  it("runGuardedBoardMutation ignores stale board responses and errors after board switch", async () => {
    let activeBoardId: string | undefined = "board-a";
    let committed: KanbanViewPayload | null = null;
    let surfacedError: string | null = null;
    const toasts: string[] = [];

    let resolveCall!: (res: {
      content: { type: "text"; text: string }[];
      structuredContent?: KanbanViewPayload;
      isError?: boolean;
    }) => void;

    const staleSuccessPromise = runGuardedBoardMutation(
      "kanban_create_card",
      { boardId: "board-a", title: "Stale card" },
      undefined,
      {
        callServerTool: () =>
          new Promise((resolve) => {
            resolveCall = resolve;
          }),
        getActiveBoardId: () => activeBoardId,
        applyToolResult: (res) => {
          committed = res.structuredContent as KanbanViewPayload;
          return committed;
        },
        setErrorMessage: (msg) => {
          surfacedError = msg;
        },
        pushToast: (title) => {
          toasts.push(title);
        },
      },
    );

    // User switches to board-b before board-a mutation completes
    activeBoardId = "board-b";
    resolveCall({
      content: [{ type: "text", text: "error on board-a" }],
      isError: true,
    });

    const result = await staleSuccessPromise;
    expect(result).toBeNull();
    expect(committed).toBeNull();
    expect(surfacedError).toBeNull();
    expect(toasts).toHaveLength(0);

    // Active board error IS surfaced clearly
    const activeErrResult = await runGuardedBoardMutation(
      "kanban_create_card",
      { boardId: "board-b", title: "Valid card" },
      { errorToastTitle: "Create failed" },
      {
        callServerTool: async () => ({
          content: [{ type: "text", text: "Validation failed" }],
          isError: true,
        }),
        getActiveBoardId: () => activeBoardId,
        applyToolResult: () => null,
        setErrorMessage: (msg) => {
          surfacedError = msg;
        },
        pushToast: (title) => {
          toasts.push(title);
        },
      },
    );
    expect(activeErrResult).toBeNull();
    expect(surfacedError).toBe("Validation failed");
    expect(toasts).toEqual(["Create failed"]);
  });
});
