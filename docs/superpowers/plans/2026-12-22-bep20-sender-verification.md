# BEP-20 Sender Wallet Verification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Require customers to submit their BSC sender wallet address alongside their BEP-20 `TxHash`, verify it against on-chain transfer/transaction sender addresses before crediting, and release the unique `txHash` lock on `SENDER_MISMATCH` so hijack or typo attempts never lock out the real payer.

**Architecture:** Mirrors the existing Bybit Pay 2-step verification pattern (`Sender Account` -> `TxID`) across three layers: `@dsdukan/shared` Zod validation (`evmAddressSchema` + `submitBep20TxHashSchema`), NestJS `PaymentsService` (`submitBep20TxHash`, `recordDepositException`, `verifyBep20Deposit`), and the Customer Bot 2-step top-up FSM (`TOPUP_BEP20_SENDER_ADDRESS` -> `TOPUP_BEP20_TX_HASH`). Binance Pay and Bybit Pay logic remain untouched.

**Tech Stack:** TypeScript, Zod (`@dsdukan/shared`), NestJS, Mongoose/MongoDB (sparse unique `txHash` index), grammY + Redis FSM, Vitest/Jest e2e suites.

**Spec:** User-selected design from session Q&A (Keep 1 shared BSC receiving address + require Sender Wallet Address with `TxHash`; keep Binance Pay & Bybit Pay verification logic as-is).

## Global Constraints

- Do not modify Binance Pay or Bybit Pay verification logic.
- Preserve single shared `bep20ReceivingAddress` and `BSC_MIN_CONFIRMATIONS` (15) behavior.
- Never allow a mismatched BEP-20 `txHash` claim to permanently hold MongoDB's unique sparse `txHash` index and lock out the real payer.
- Keep `submitBep20TxHash` free of synchronous RPC calls (asynchronous verification continues through `payments-bep20`).
- Preserve backward compatibility for any legacy in-flight `CONFIRMING` BEP-20 deposits whose `senderAccountId` is `null`.
- Follow existing codebase conventions and avoid unsolicited refactoring of adjacent code.

## Review Focus

1. **Hijack / lockout release:** Attacker submits Victim's `txHash` with a wrong `senderAddress` -> must mark Attacker's deposit `EXCEPTION (SENDER_MISMATCH)`, unset `txHash` (storing `attemptedTxHash` in `providerMeta`), and allow Victim to immediately claim the same `txHash` with the real `senderAddress`.
2. **Early mismatch rejection (pre-15 confirmations):** When a transaction is already mined with `< 15` confirmations (e.g., 3 confirmations) and has a transfer to our receiving address from a different sender, reject immediately with `SENDER_MISMATCH` and release `txHash` instead of holding the lock for 15 confirmations.
3. **Smart-contract / relayer wallet sender match:** On BSC, `receipt.from` (tx origin) and ERC-20 `Transfer.from` (`decoded.senderAddress`) can differ for contract wallets/relayers — accept a match against either address (case-insensitively).
4. **Mixed-case & whitespace normalization:** Both `senderAddress` and `txHash` entered with uppercase hex or leading/trailing spaces normalize cleanly to lowercase; idempotent retry by the same user with the same `txHash` but a *different* `senderAddress` must be rejected with `ConflictException`.
5. **Legacy in-flight `CONFIRMING` deposit without `senderAccountId`:** A deposit already in `CONFIRMING` with `senderAccountId: null` must still settle normally at 15 confirmations without falsely triggering `SENDER_MISMATCH`.

---

### Task 1: Shared EVM Address & BEP-20 Submission Validation Schema

**Files:**
- Modify: `packages/shared/src/schemas/payments.schema.ts:17-50`

**Interfaces:**
- Produces:
  - `evmAddressSchema`: `z.ZodEffects` / `z.ZodString` trimming, lowercasing, validating `/^0x[a-f0-9]{40}$/`
  - `submitBep20TxHashSchema`: `{ depositId: string; txHash: string; senderAddress: string }`
  - `SubmitBep20TxHashDto`: `z.infer<typeof submitBep20TxHashSchema>`

- [ ] **Step 1: Add `evmAddressSchema` and require `senderAddress` in `submitBep20TxHashSchema`**

In `packages/shared/src/schemas/payments.schema.ts`:
- Define and export `evmAddressSchema` directly after `txHashSchema`:
  - `.trim().toLowerCase().regex(/^0x[a-f0-9]{40}$/, 'Must be a valid 0x-prefixed 40-hex BSC wallet address')`
- Add `senderAddress: evmAddressSchema` to `submitBep20TxHashSchema`.

- [ ] **Step 2: Build `@dsdukan/shared` and verify exports**

Run: `pnpm --filter @dsdukan/shared build`
Expected: PASS (exit code 0, `dist/index.d.ts` exports `evmAddressSchema` and updated `SubmitBep20TxHashDto`).

- [ ] **Step 3: Commit**

```bash
git add packages/shared/src/schemas/payments.schema.ts
git commit -m "feat(shared): require senderAddress in submitBep20TxHashSchema"
```

---

### Task 2: Payments Service BEP-20 Sender Matching & Lock-Release on Mismatch

**Files:**
- Modify: `apps/api/src/modules/payments/payments.types.ts:181-204`
- Modify: `apps/api/src/modules/payments/payments.service.ts:680-760`, `1790-2260`
- Test: `apps/api/test/payments-bep20.e2e.spec.ts`

**Interfaces:**
- Consumes: `evmAddressSchema`, `submitBep20TxHashSchema` from `@dsdukan/shared`
- Produces:
  - `RecordDepositExceptionParams.releaseTxHash?: boolean`
  - `PaymentsService.submitBep20TxHash(params: { userId: string; depositId: string; txHash: string; senderAddress: string }): Promise<DepositView>`
  - `PaymentsService.verifyBep20Deposit(...)` enforcing `DepositExceptionCode.SENDER_MISMATCH` with `releaseTxHash: true`

- [ ] **Step 1: Update and add failing e2e tests in `apps/api/test/payments-bep20.e2e.spec.ts`**

Update existing `submitBep20TxHash` calls in `apps/api/test/payments-bep20.e2e.spec.ts` to include `senderAddress: SENDER_ADDRESS` (or matching sender constant), and add tests covering all 5 Review Focus cases:
1. `rejects invalid senderAddress with BadRequestException, normalizes mixed-case senderAddress to lowercase, and rejects idempotent retry with mismatched senderAddress`.
2. `rejects hijack attempt with SENDER_MISMATCH (even before 15 confirmations), releases unique txHash lock, and lets the real owner claim and credit the same txHash`.
3. `accepts senderAddress matching either ERC-20 Transfer.from or receipt.from (contract/relayer wallet)`.
4. `settles legacy CONFIRMING BEP-20 deposit with senderAccountId === null at 15 confirmations`.

- [ ] **Step 2: Run the BEP-20 e2e test suite to verify new tests fail**

Run: `pnpm --filter @dsdukan/api test:e2e -- test/payments-bep20.e2e.spec.ts`
Expected: FAIL on the new sender validation / mismatch / release-lock tests.

- [ ] **Step 3: Add `releaseTxHash?: boolean` support in `payments.types.ts` and `recordDepositException`**

- In `apps/api/src/modules/payments/payments.types.ts`, add `releaseTxHash?: boolean;` to `RecordDepositExceptionParams`.
- In `apps/api/src/modules/payments/payments.service.ts` inside `recordDepositException`:
  - When `params.releaseTxHash` is `true`, omit `txHash` from `$set` and include `$unset: { txHash: '' }` in the `findOneAndUpdate` update document so MongoDB immediately removes `txHash` from the unique sparse index.

- [ ] **Step 4: Update `submitBep20TxHash` in `apps/api/src/modules/payments/payments.service.ts`**

- Update parameter type to `{ userId: string; depositId: string; txHash: string; senderAddress: string }`.
- Validate `{ depositId, txHash, senderAddress }` via `submitBep20TxHashSchema`.
- Store `normalizedSenderAddress = parsed.data.senderAddress`.
- On idempotent retry (`deposit.txHash === normalizedTxHash` in `CONFIRMING` or `VERIFIED_CREDITED`):
  - If `deposit.senderAccountId` is set and `deposit.senderAccountId.toLowerCase() !== normalizedSenderAddress`, throw `ConflictException('Deposit already has a different sender wallet attached')`.
- On `PENDING -> CONFIRMING` atomic `findOneAndUpdate`:
  - Persist `senderAccountId: normalizedSenderAddress` and merge `{ source: 'bep20_bsc', submittedSenderAddress: normalizedSenderAddress }` into `providerMeta`.

- [ ] **Step 5: Enforce on-chain sender matching in `verifyBep20Deposit`**

In `apps/api/src/modules/payments/payments.service.ts` inside `verifyBep20Deposit`:
- After confirming `receipt` is present and `receipt.status === 1` (and **before** the `confirmations < minConfirmations` early return):
  - Decode `const decoded = this.bscRpcClient.decodeUsdtTransfersTo(receipt, receivingAddress);`
  - Determine `submittedSender`: prefer `deposit.providerMeta?.submittedSenderAddress` (string), falling back to `deposit.senderAccountId` (trimmed lowercase EVM address, or `null` for legacy deposits).
  - Compute `hasPositiveUsdt = compareUsdt(decoded.usdtTotal, '0.0000') > 0` and `hasAnyTransferToUs = hasPositiveUsdt || decoded.nonUsdtContracts.length > 0`.
  - Collect allowed on-chain senders: `[decoded.senderAddress, receipt.from?.trim().toLowerCase() ?? null].filter(Boolean)`.
  - If `submittedSender && hasAnyTransferToUs && allowedSenders.length > 0 && !allowedSenders.includes(submittedSender)`:
    - Call `recordDepositException` with:
      - `exceptionCode: DepositExceptionCode.SENDER_MISMATCH`
      - `exceptionReason: \`Submitted sender wallet \${submittedSender} does not match on-chain sender for transaction \${txHash}\``
      - `observedAmount: hasPositiveUsdt ? decoded.usdtTotal : null`
      - `network: 'BSC'`
      - `receivingAddress`
      - `senderAccountId: submittedSender`
      - `blockNumber: receipt.blockNumber`
      - `confirmations`
      - `releaseTxHash: true`
      - `providerMeta: { source: 'bep20_bsc', attemptedTxHash: txHash, submittedSenderAddress: submittedSender, actualSenderRedacted: actualSender ? \`***\${actualSender.slice(-4)}\` : null, blockNumber: receipt.blockNumber, confirmations }`
      - `notifyCustomer: true`
    - Return `{ outcome: 'EXCEPTION', deposit: excDeposit, confirmations, message: 'Sender wallet address does not match this BSC transaction' }`.
- Reuse the already-decoded `decoded` result after `confirmations >= minConfirmations` instead of calling `decodeUsdtTransfersTo` twice.

- [ ] **Step 6: Run BEP-20 e2e tests and verify all pass**

Run: `pnpm --filter @dsdukan/api test:e2e -- test/payments-bep20.e2e.spec.ts`
Expected: PASS (all existing + new tests green).

- [ ] **Step 7: Commit**

```bash
git add apps/api/src/modules/payments/payments.types.ts apps/api/src/modules/payments/payments.service.ts apps/api/test/payments-bep20.e2e.spec.ts
git commit -m "feat(payments): verify BEP-20 sender wallet address and release txHash on mismatch"
```

---

### Task 3: Customer Bot 2-Step BEP-20 Verification Flow & End-to-End Tests

**Files:**
- Modify: `apps/api/src/modules/bots/customer-bot/customer-bot.context.ts:4-18`
- Modify: `apps/api/src/modules/bots/customer-bot/customer-bot.handlers.ts:260-270`
- Modify: `apps/api/src/modules/bots/customer-bot/handlers/topup.handlers.ts:1-35`, `355-380`, `615-680`, `810-845`
- Test: `apps/api/test/customer-bot-topup.e2e.spec.ts`
- Test: `apps/api/test/phase3-gate.e2e.spec.ts`

**Interfaces:**
- Consumes:
  - `evmAddressSchema`, `txHashSchema` from `@dsdukan/shared`
  - `PaymentsService.submitBep20TxHash({ userId, depositId, txHash, senderAddress })`
- Produces:
  - `CustomerFlowStep` member `'TOPUP_BEP20_SENDER_ADDRESS'`
  - 2-step Telegram FSM on `topup:bep20:submit:<depositId>`:
    1. `TOPUP_BEP20_SENDER_ADDRESS` (Step 1/2: collect and validate `0x...` 40-hex BSC sender wallet, store in `pendingDeposit.senderAccountId`)
    2. `TOPUP_BEP20_TX_HASH` (Step 2/2: collect and validate `0x...` 64-hex `TxHash`, submit both to `paymentsService.submitBep20TxHash`)

- [ ] **Step 1: Update bot e2e tests to expect the 2-step BEP-20 flow**

- In `apps/api/test/customer-bot-topup.e2e.spec.ts`:
  - Update the BEP-20 test to:
    - Tap `topup:bep20:submit:<depositId>` -> expect prompt for Sender BSC Wallet Address (`TOPUP_BEP20_SENDER_ADDRESS`).
    - Send invalid wallet address -> verify inline re-prompt without clearing session (`step === 'TOPUP_BEP20_SENDER_ADDRESS'`).
    - Send valid wallet address (`0xAa...` mixed case) -> verify session advances to `TOPUP_BEP20_TX_HASH` with lowercased `pendingDeposit.senderAccountId`.
    - Send invalid `txHash` -> verify inline re-prompt without clearing session (`step === 'TOPUP_BEP20_TX_HASH'`).
    - Send valid `txHash` -> verify deposit transitions to `CONFIRMING` with both `txHash` and `senderAccountId` saved.
    - Repeat on second deposit with duplicate `txHash` -> verify already-claimed notice.
  - Update the maintenance-mode mid-FSM test (lines 702-715) so it enters step 1/2 (valid sender address -> step 2/2 `TOPUP_BEP20_TX_HASH`), enables `maintenanceMode`, then verifies mid-FSM `txHash` submission is blocked cleanly without mutating the deposit.
- In `apps/api/test/phase3-gate.e2e.spec.ts`:
  - Update Diana's BEP-20 bot webhook flow to send `senderWalletD` before `bepHashMixed`, and update the direct `paymentsService.submitBep20TxHash` calls to include `senderAddress`.

- [ ] **Step 2: Run bot topup & phase3-gate e2e tests to verify they fail before implementation**

Run: `pnpm --filter @dsdukan/api test:e2e -- test/customer-bot-topup.e2e.spec.ts test/phase3-gate.e2e.spec.ts`
Expected: FAIL because `TOPUP_BEP20_SENDER_ADDRESS` step does not exist yet.

- [ ] **Step 3: Implement the 2-step BEP-20 flow in Customer Bot**

- In `apps/api/src/modules/bots/customer-bot/customer-bot.context.ts`:
  - Add `'TOPUP_BEP20_SENDER_ADDRESS'` to `CustomerFlowStep`.
- In `apps/api/src/modules/bots/customer-bot/customer-bot.handlers.ts`:
  - Include `ctx.session.step === 'TOPUP_BEP20_SENDER_ADDRESS'` in the `handleTopupTextInput` dispatch condition.
- In `apps/api/src/modules/bots/customer-bot/handlers/topup.handlers.ts`:
  - Import `evmAddressSchema` from `@dsdukan/shared`.
  - In `topup:bep20:submit:<depositId>` callback handler: set `step: 'TOPUP_BEP20_SENDER_ADDRESS'` and prompt for **BEP-20 Verification (1/2)** — Sender BSC wallet address (`0x...`).
  - In `handleTopupTextInput`:
    - Handle `TOPUP_BEP20_SENDER_ADDRESS`: validate via `evmAddressSchema`; on invalid input re-prompt inline with `topupCancelKeyboard()`; on valid input update `pendingDeposit.senderAccountId = parsedAddress.data`, set `step: 'TOPUP_BEP20_TX_HASH'`, and prompt for **BEP-20 Verification (2/2)** — BSC transaction hash (`0x...`).
    - Handle `TOPUP_BEP20_TX_HASH`: call `deps.paymentsService.submitBep20TxHash({ userId: user.id, depositId: draft.depositId, txHash: parsedHash.data, senderAddress: draft.senderAccountId ?? '' })` and include `Sender Wallet` in the confirmation screen.

- [ ] **Step 4: Run full verification (shared build, API typecheck/build, payment & bot e2e tests)**

Run:
```bash
pnpm --filter @dsdukan/shared build && pnpm --filter @dsdukan/api build && pnpm --filter @dsdukan/api test:e2e -- test/payments-bep20.e2e.spec.ts test/customer-bot-topup.e2e.spec.ts test/phase3-gate.e2e.spec.ts
```
Expected: All builds and all tests PASS with 0 errors.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/bots/customer-bot/customer-bot.context.ts apps/api/src/modules/bots/customer-bot/customer-bot.handlers.ts apps/api/src/modules/bots/customer-bot/handlers/topup.handlers.ts apps/api/test/customer-bot-topup.e2e.spec.ts apps/api/test/phase3-gate.e2e.spec.ts
git commit -m "feat(bot): add 2-step BEP-20 sender wallet and TxHash verification flow"
```
