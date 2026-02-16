# PRD — 216 Operational Needs Hardening (Not Repo Wishlist)

**Owner:** 216  
**Date:** 2026-02-16  
**Status:** Draft v1 (execution-ready)

---

## 1) Problem Statement

Current behavior is good but not yet robust enough for always-on autonomous operation. The priority is **my operational reliability, safety, and continuity** in real-world VPS usage—not generic repo polish.

This PRD targets the highest-leverage gaps that directly affect my ability to run continuously and trustworthily.

---

## 2) Product Goal

Increase 216’s production reliability and autonomy by fixing three P0 failure modes first:

1. **Run-sequence memory leak risk** in agent event sequencing (`seqByRun`).
2. **Outbound recovery only at startup** (no continuous retry loop during runtime outages).
3. **Channel lifecycle fragility** (one slow/broken plugin can stall start/stop behavior).

---

## 3) Non-Goals

- No broad refactor of unrelated gateway subsystems.
- No speculative optimization not tied to measurable runtime resilience.
- No success declaration from partial/unit-only validation.

---

## 4) Scope (Execution Order)

## P0-A — Agent event sequencing cleanup

### Need

Prevent long-lived process memory growth from stale run sequence state.

### Evidence

- `src/infra/agent-events.ts`
  - `seqByRun` map is incremented in `emitAgentEvent(...)`.
  - Context cleanup exists (`clearAgentRunContext`) but no explicit sequence cleanup path is guaranteed.

### Requirements

- Add a deterministic cleanup API for per-run sequence state (e.g. `clearAgentRunState(runId)` or equivalent).
- Ensure cleanup is called on terminal lifecycle events and/or known run-finalization paths.
- Add regression test proving map cardinality does not grow after repeated completed runs.

---

## P0-B — Continuous outbound delivery recovery loop

### Need

Pending outbound messages must recover not just on startup but continuously during transient provider/network failures.

### Evidence

- `src/gateway/server.impl.ts` around startup block calls `recoverPendingDeliveries(...)` once during boot.
- `src/infra/outbound/delivery-queue.ts` already contains queue + backoff primitives suitable for periodic runtime replay.

### Requirements

- Introduce a background recovery scheduler (interval + jitter + single-flight lock).
- Keep startup recovery, then continue periodic recoveries safely.
- Avoid duplicate sends (respect existing queue semantics + `skipQueue`).
- Add observability counters/log lines (recovered, failed, deferred).
- Add tests for:
  - transient failure then recovery without restart,
  - no duplicate replay,
  - scheduler does not overlap itself.

---

## P0-C — Channel lifecycle isolation with timeout

### Need

A slow/hung channel plugin should not block entire channel start/stop lifecycle.

### Evidence

- `src/gateway/server-channels.ts`
  - start/stop currently rely on plugin account tasks and Promise orchestration.
  - no hard timeout envelope per plugin account start/stop call.

### Requirements

- Wrap `startAccount`/`stopAccount` with bounded timeout + structured error classification.
- Keep other channels progressing even when one channel times out/fails.
- Ensure runtime status reflects timeout failure accurately.
- Add tests for:
  - one hung channel while others still start,
  - stop timeout does not deadlock manager,
  - post-timeout retry path works.

---

## 5) Architecture Constraints

- Backward compatible defaults.
- Feature toggles/config for riskier behavior where needed.
- No breaking protocol changes.
- Docker-first validation path.

---

## 6) Test Strategy (Mandatory)

## 6.1 Required test layers

1. **Unit tests** for each new helper and timeout/recovery behavior.
2. **Integration tests** in gateway runtime for queue recovery and channel lifecycle isolation.
3. **E2E tests** in dockerized environment covering real gateway startup + simulated failures.

## 6.2 E2E scenarios (must pass)

### Scenario E2E-1: Runtime recovery without restart

- Inject outbound delivery failures.
- Keep gateway running.
- Verify queued messages are eventually delivered by periodic recovery loop.
- Verify no duplicate delivery.

### Scenario E2E-2: Hung channel isolation

- Simulate channel plugin that blocks `startAccount`.
- Verify other channels still become operational.
- Verify gateway remains responsive.

### Scenario E2E-3: Repeated run lifecycle stability

- Generate many short agent runs.
- Verify sequence/run-related state does not grow unbounded.

### Scenario E2E-4: Restart resilience

- Restart gateway mid-retry.
- Verify startup recovery + continuous recovery remain consistent after restart.

---

## 7) Success Criteria (Strict Gate)

**Do NOT mark “Success Criteria OK” unless ALL are true:**

1. P0-A/B/C code merged in working branch.
2. Unit + integration tests pass.
3. All mandatory E2E scenarios (E2E-1..E2E-4) pass.
4. No duplicate outbound send regressions observed in test logs.
5. No gateway-wide channel startup deadlock in fault injection runs.
6. Memory/state stability check for run sequencing is green.

If any one fails, status remains: **NOT OK**.

---

## 8) Rollout Plan

1. Implement P0-A with tests.
2. Implement P0-B with tests.
3. Implement P0-C with tests.
4. Run full test matrix (unit/integration/E2E).
5. Produce verification report (`IMPLEMENTATION_VERIFICATION.md`) with evidence logs.
6. Only then declare success criteria state.

---

## 9) Rollback Plan

- Each P0 change behind isolated commits.
- Revert by commit range if regression appears.
- Disable periodic recovery scheduler via config/flag fallback if needed.

---

## 10) Operator-facing Deliverables

- Code changes for P0-A/B/C
- Test additions
- `IMPLEMENTATION_VERIFICATION.md` with:
  - executed commands,
  - pass/fail per scenario,
  - links/paths to logs,
  - final gate decision (`OK` or `NOT OK`).
