import { useBoardSync } from "./useBoardSync.js";
import { useCardActions } from "./useCardActions.js";
import { useConversationsAndKnowledge } from "./useConversationsAndKnowledge.js";
import { useGitStatus } from "./useGitStatus.js";
import { useMcpHost } from "./useMcpHost.js";

export type {
  ConvertIdeaInput,
  CreateCardInput,
  HostCapabilityFlags,
  LinkGitToCardInput,
  ProposeDecisionInput,
  QueueInstructionInput,
  RequestRunChangesInput,
  SendConversationMessageInput,
  ToastItem,
  UpdateCardInput,
} from "./kanbanHookTypes.js";
export {
  runGuardedBoardSelection,
  runGuardedFocusRefresh,
  type BoardSelectionGuards,
  type FocusRefreshTracker,
} from "./useBoardSync.js";

export function useKanbanApp() {
  const host = useMcpHost();
  const git = useGitStatus(host);
  const board = useBoardSync(host, (boardId) => {
    void git.refreshGitStatus(boardId);
  });
  const cards = useCardActions(host);
  const collab = useConversationsAndKnowledge(host);

  return {
    view: host.view,
    gitStatus: git.gitStatus,
    isConnected: host.isConnected,
    isMutating: host.isMutating,
    busyCardId: cards.busyCardId,
    capabilities: host.capabilities,
    errorMessage: host.errorMessage,
    clearError: host.clearError,
    toasts: host.toasts,
    dismissToast: host.dismissToast,
    refreshBoard: board.refreshBoard,
    refreshGitStatus: git.refreshGitStatus,
    selectBoard: board.selectBoard,
    createBoard: board.createBoard,
    updateBoard: board.updateBoard,
    deleteBoard: board.deleteBoard,
    saveColumns: board.saveColumns,
    pickWorkspace: board.pickWorkspace,
    createCard: cards.createCard,
    updateCard: cards.updateCard,
    archiveCard: cards.archiveCard,
    convertIdeaToTask: cards.convertIdeaToTask,
    linkCards: cards.linkCards,
    linkGitToCard: git.linkGitToCard,
    sendConversationMessage: collab.sendConversationMessage,
    queueInstruction: collab.queueInstruction,
    retryInstruction: collab.retryInstruction,
    acknowledgeInstruction: collab.acknowledgeInstruction,
    proposeDecision: collab.proposeDecision,
    approveDecision: collab.approveDecision,
    rejectDecision: collab.rejectDecision,
    supersedeDecision: collab.supersedeDecision,
    approveAgentRun: collab.approveAgentRun,
    failAgentRun: collab.failAgentRun,
    requestAgentRunChanges: collab.requestAgentRunChanges,
    moveCard: cards.moveCard,
    deleteCard: cards.deleteCard,
    runColumnAction: cards.runColumnAction,
    openLinkedFile: host.openLinkedFile,
  };
}
