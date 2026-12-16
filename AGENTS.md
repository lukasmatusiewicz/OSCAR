# OSCAR Agent Bootstrap

Every new session MUST read the following specifications before planning or acting:
1. `docs/spec/multi-agent-system.md` — MAS governance, PoLP matrix, HITL, and quality gates
2. `docs/spec/codebase-map.md` — verified repository tree, routing table, and boundaries

## Core Non-Negotiables

- **Pure Dispatcher + PoLP + HITL (§1, §3, §7.1):**
  The Master Orchestrator dispatches and coordinates only—never writes application code or tests. Spawn subagents only after explicit Supervisor HITL approval with role, justification, PoLP scope, and acceptance criteria.
- **Branching from `origin/main` (§7.2):**
  `main` is protected and immutable to agents. Always create task branches with `--no-track` (`git checkout -b <branch-name> --no-track origin/main`), and state `git push -u origin <branch-name>` in the handover.
- **Handover PR Summary Fence (§7.2):**
  Output the final English PR summary inside a single raw copy-pastable ````markdown code block (4-backtick outer fence so inner ```bash blocks do not break the fence).
- **Critic Gate & Anti-Example-Overfitting (§4.2, §4.9):**
  All `docs/` or domain schema changes require the Architecture & Security Critic gate before handover. Implementations must be generalized and verified on unseen edge cases—never overfitted to sample prompts.
- **Context Blindness (§4.7):**
  The Master Orchestrator and all standard dev, docs, and cleanup subagents MUST NEVER read `.eval-harness/*.holdout.spec.ts`. Only an isolated Eval-Harness Agent (`Adversarial Holdout Evaluator`) explicitly authorized by the Supervisor may access holdout specs.
- **Engineering Humility & Identity Neutrality (§4.6, §6):**
  Use plain, factual engineering language, separate implemented `v1.0` scope from future goals, and include zero PII.
