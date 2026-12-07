# Kanban Gravity — Your AI Project Companion

> **Organize your work. Communicate with your AI. Stay in control.**

![Kanban Gravity Hero Showcase](./assets/hero-banner.svg)

---

## Why Kanban Gravity?

Working with AI coding agents across multiple sessions often breaks down in the same predictable ways:

- **Ideas get lost** in ephemeral chat scrolls—or worse, clutter your active sprint board before they are even scoped.
- **Context gets repeated** every time you open a new thread.
- **Agent progress is opaque**: you cannot easily tell whether an agent finished a run, hit a blocker, or is waiting for your review.
- **Important decisions disappear** into chat history instead of becoming durable project memory.

**Kanban Gravity** is an Antigravity community MCP App plugin (Side Pane & Full Page) built to solve this. It is not a bloated Jira clone and not a complex multi-agent orchestrator—it is a **lightweight, reliable coordination layer** that keeps you and your AI agent aligned across every session.

---

## The Three Pillars

![Kanban Gravity Three Pillars](./assets/pillars-showcase.svg)

| Pillar                 | What It Solves                           | How It Works                                                                                                                                                          |
| :--------------------- | :--------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Communicate**     | Scattered prompts & disconnected threads | Hybrid communication: work natively in Antigravity chat **or** from Kanban Gravity's contextual threads, backed by an explicit `PendingInstruction` queue.            |
| **2. Organize**        | Ideas mixed with executable tasks        | Three distinct card types (**Idea**, **Note**, **Task**) with dedicated lifecycles, search, tags, pinning, archiving, and structured **Project Knowledge**.           |
| **3. Track & Control** | Unclear agent state & silent changes     | Separates business task status from technical `AgentRun` execution (`Running → Awaiting Review → Approved`), and requires human approval for every proposed decision. |

---

## How Hybrid Collaboration Works

Kanban Gravity adapts to how you actually work inside Antigravity—whether you are chatting directly with your agent (Mode A) or managing work from the plugin UI (Mode B).

```mermaid
flowchart TD
    subgraph ModeA["Mode A: Direct Antigravity Chat"]
        direction TB
        UserChat["User chats with Agent in Antigravity"]
        AgentMCP["Agent reads ContextBuilder & Tasks via MCP"]
    end

    subgraph ModeB["Mode B: Kanban Gravity UI (Side Pane / Full Page)"]
        direction TB
        UI["Overview · Board · Ideas & Notes · Conversations"]
        Bridge["Agent Bridge (sendMessage / updateModelContext)"]
    end

    subgraph Core["Shared Structured Project Memory"]
        direction TB
        Queue["PendingInstruction Queue (Queued → Delivered → Acknowledged)"]
        Store["Boards · Cards · Decisions · AgentRuns · ActivityEvents"]
    end

    UserChat --> AgentMCP
    AgentMCP --> Store
    AgentMCP --> Queue
    UI --> Bridge
    Bridge -->|"When live session active"| UserChat
    Bridge -->|"When async / offline"| Queue
    UI --> Store

    classDef modeA fill:#1e1b4b,stroke:#818cf8,color:#f8fafc
    classDef modeB fill:#0c4a6e,stroke:#38bdf8,color:#f8fafc
    classDef core fill:#064e3b,stroke:#34d399,color:#f8fafc

    class UserChat,AgentMCP modeA
    class UI,Bridge modeB
    class Queue,Store core
```

> **Zero Black-Box Assumptions:** Kanban Gravity never pretends to read private internal Antigravity chats or wake idle agents on demand. When an agent is not directly reachable, instructions are transparently queued (`Queued`) until the agent fetches and acknowledges them (`Acknowledged`).

---

## From Raw Idea to Validated Delivery

Every piece of project information has a clear place and never gets silently deleted or auto-approved.

```mermaid
flowchart TD
    subgraph Capture["1. Quick Capture (+ New Card)"]
        direction TB
        Idea["Idea (inbox → exploring → planned → converted)"]
        Note["Note (active · pinned · favorite)"]
    end

    subgraph Execution["2. Task & Agent Execution"]
        direction TB
        Task["Task (todo → preparing → in_progress → review → done)"]
        Run["AgentRun (queued → running → awaiting_review → approved)"]
        Blocker["Blocked State (explicit reason reported)"]
    end

    subgraph Governance["3. Human-in-the-Loop Governance"]
        direction TB
        Prop["Agent Proposes Decision (status: proposed)"]
        Approve["User Reviews & Approves (status: approved)"]
        Knowledge["Project Knowledge (ContextBuilder)"]
    end

    Idea -->|"Convert without deleting original"| Task
    Note -->|"Linked as reference"| Task
    Task --> Run
    Run -->|"Missing info"| Blocker
    Run -->|"Work complete"| Approve
    Prop -->|"Never auto-approved"| Approve
    Approve --> Knowledge
    Knowledge -->|"Filtered context"| Task

    classDef cap fill:#0c4a6e,stroke:#38bdf8,color:#f8fafc
    classDef exec fill:#1e1b4b,stroke:#818cf8,color:#f8fafc
    classDef gov fill:#064e3b,stroke:#34d399,color:#f8fafc
    classDef warn fill:#451a03,stroke:#fbbf24,color:#f8fafc

    class Idea,Note cap
    class Task,Run exec
    class Prop,Approve,Knowledge gov
    class Blocker warn
```

---

## Key Features at a Glance

- **Overview Dashboard:** Instant project pulse—task counts (`To Do`, `In Progress`, `Awaiting Review`, `Done`, `Blocked`), active agent runs, blockers, and recent notes.
- **Kanban Board:** Drag-and-drop lanes, search & tag/priority filters, WIP indicators, and clear separation between task status and `AgentRun` status.
- **Ideas & Notes Library:** Capture sparks in 3 seconds with **+ New Card**, organize with tags/favorites/pins, and convert ideas into linked tasks while preserving the original idea.
- **Contextual Conversations:** Project-wide thread plus per-card conversations that automatically carry relevant project knowledge via `ContextBuilder`.
- **Project Knowledge & Decisions:** Durable architecture choices, constraints, and conventions. Agents can _propose_ decisions; **only you** can approve, reject, or supersede them.
- **Security-First Design:** Card metadata is never interpolated into shell commands (`KANBAN_*` env isolation), and user data is archived rather than auto-deleted.

---

## Product Evolution Roadmap

| Phase                   | Focus                          | Highlights                                                                                                                                                                                                        |
| :---------------------- | :----------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **V1 (Current Target)** | **Solid AI Project Companion** | Typed `Idea / Note / Task` model, `v1 → v2` safe JSON migration, Overview, Ideas & Notes, Conversations & `PendingInstruction` queue, `AgentRun` review, Project Knowledge & Decisions, Shell security hardening. |
| **P2 (Next)**           | **Scale & Deep Context**       | SQLite persistence (`StoreRepository`), FTS5 global search, Git branch/commit linking (read-only), full Activity Timeline & notifications.                                                                        |
| **P3 (Future)**         | **Automation & Multi-Agent**   | Multi-agent task claiming, event-driven Outbox automations, velocity/turnaround reporting, external tracker sync & multi-user attribution.                                                                        |

---

_For full functional and technical specifications, see [docs/PRD.md](./PRD.md). For the step-by-step engineering roadmap, see [docs/IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md)._
