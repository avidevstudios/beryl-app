# Beryva Swap: Beryva's own contracts (phase I-6)

Beryva Swap is Beryva's own constant-product AMM (the Uniswap V2 design), written for this app and deployed on **Ethereum Sepolia only**. It swaps Sepolia ETH and Circle's test USDC. **Mainnet use is a pause point** (`docs/INTEGRATION_PLAN.md` section 13): nothing here goes to a real network without an independent professional audit and the owner's written go-ahead.

## Where things are

| Path | What |
|---|---|
| `contracts/src/BeryvaFactory.sol` | Creates one pool per token pair (CREATE2, so a pool's address is fixed by its tokens) and keeps the list. No owner. |
| `contracts/src/BeryvaPair.sol` | One pool: holds two tokens, swaps at the price their reserves set (x × y = k), keeps 0.3% of each swap's input for liquidity providers, and issues LP tokens (`BRV-LP`). |
| `contracts/src/BeryvaRouter.sol` | What people (and the app) call: swaps with a minimum to receive and a deadline, adds and removes liquidity, wraps and unwraps ETH through WETH. Never keeps tokens or ETH between calls. |
| `contracts/src/BeryvaLibrary.sol` | The quote maths. `lib/beryva/swap/amm.ts` is the same maths in the app, and both are tested against the same vectors. |
| `contracts/test/` | Foundry unit, fuzz and invariant tests, and a Sepolia fork test. |
| `contracts/script/Deploy.s.sol` | Deploys the factory and router on Sepolia and seeds the ETH/USDC pool. Refuses any other chain. |
| `contracts/script/LiveSwap.s.sol` | A real swap both ways on Sepolia from the throwaway deployer wallet. |
| `lib/beryva/swap-config.ts` | **The deployed addresses (one place)**, slippage, deadline, price-impact and per-swap limits. |

## Tooling (owner decisions, 2026-10-22)

- Foundry (`forge` 1.8.1), Solidity **0.8.30** pinned in `contracts/foundry.toml`, optimizer 200 runs, EVM `cancun`, legacy code generation (no `via_ir`).
- OpenZeppelin Contracts **v5.7.0** (`ERC20`, `SafeERC20`, `ReentrancyGuard`, `Math`) and forge-std **v1.17.0**. They aren't committed; install them from `contracts/` with:
  `forge install --no-git OpenZeppelin/openzeppelin-contracts@v5.7.0 foundry-rs/forge-std@v1.17.0`
- Slither 0.11.6 in its own Python venv outside the repo (`~/.venvs/slither`).

Licences: OpenZeppelin Contracts and forge-std are MIT; Beryva's contracts are MIT.

## What each contract does

**BeryvaPair (a pool).**
- `mint(to)`: the caller sends both tokens first. The first deposit gets `sqrt(x × y) − 1000` LP tokens, and 1,000 are locked forever at `0x…dEaD`, so the share price can't be pushed so high that later deposits round to nothing. Later deposits get the smaller of the two proportional shares (anything beyond the pool's ratio stays in the pool).
- `burn(to)`: the caller sends LP tokens first and gets its share of both tokens, rounded down.
- `swap(amount0Out, amount1Out, to)`: the caller sends the input first. The pool works out what came in, and the new balances (less 0.3% of the input) must keep `reserve0 × reserve1` at least where it was, or the whole call reverts. Checks, then effects (reserves updated), then the one outside call (the transfer out).
- `skim(to)` and `sync()`: handle tokens sent to the pool by mistake.
- Every state-changing function has OpenZeppelin's `nonReentrant`.

**BeryvaRouter.**
- `swapExactETHForTokens`, `swapExactTokensForETH`, `swapExactTokensForTokens`: exact input, a minimum out (`amountOutMin`, from the slippage setting) and a deadline. Multi-hop paths work, but the app only uses `[WETH, USDC]` and `[USDC, WETH]`.
- `addLiquidity`, `addLiquidityETH` (refunds unused ETH), `removeLiquidity`, `removeLiquidityETH`, each with minimums and a deadline. Creating a pool's first liquidity also creates the pool.
- Accepts ETH only from WETH (when unwrapping). Sends ETH with a checked low-level call.

**BeryvaFactory.** `createPair(tokenA, tokenB)` sorts the tokens, refuses identical or zero addresses and duplicates, and deploys the pool with CREATE2.

**Left out on purpose:** flash swaps (no callback into an outside contract during a swap), the protocol-fee switch (all fees go to liquidity providers), TWAP price accumulators (a thin test pool is no price oracle; I-9 uses Chainlink), "exact output" swaps, permit-based removals, and tokens that charge a fee on transfer or rebase.

## Security assumptions

1. **Tokens are standard ERC-20s.** WETH9 and Circle's USDC behave. Fee-on-transfer, rebasing or callback tokens (ERC-777) are not supported; a pool with one could be drained or stuck. The app only ever uses WETH/USDC, and the factory doesn't stop anyone creating other pools on the test network.
2. **The price is the pool's own price.** A thin pool can be moved by anyone with money. People are protected by `amountOutMin` (slippage) and the deadline. The app also refuses swaps with more than 30% price impact and warns from 1% and 5%. The app fixes the minimum at the review; if the price moves past it, the network refuses to estimate the swap and the person gets a new quote, rather than a transaction that would revert and still cost a fee.
3. **Front-running and sandwiching** are possible on any public AMM. Slippage limits how much they cost. On Sepolia there's no real value to take.
4. **No admin keys.** Nothing can be paused, upgraded or changed after deployment. A bug means deploying new contracts and moving liquidity.
5. **The app's approvals are for exact amounts.** Beryva never asks for an unlimited USDC allowance. The approval is its own transaction, confirmed with the Beryva lock (or in the linked wallet).
6. **The key worker checks every swap before signing:** the right router, path and value, the reviewed amount and minimum, a deadline within the next day, and that the output goes **to the wallet itself**. A compromised server can't redirect a swap's payout (`lib/beryva/keys/sign.ts`, `lib/beryva/tx/swap.ts`).

## Test results (2026-10-22)

`cd contracts && forge test`: **36 passed, 1 skipped** (the fork test, which only runs with `BERYVA_FORK_RPC`).

- **27 unit tests:** factory (sorting, duplicates, zero and identical addresses, the CREATE2 address); pool (first deposit locks 1,000, too-small first deposit, proportional deposits, withdrawals rounded down, minimums, swaps without input, outputs too big, invalid recipients, skim and sync, the exact quote passes and one unit more reverts); router (the quote is paid exactly, slippage and deadline revert, a price that moved before it ran, allowance needed, wrong paths, zero recipients, unknown pairs, ETH only from WETH, a recipient that refuses ETH, a reentrancy attempt blocked, multi-hop, the fee staying in the pool); the shared quote vectors.
- **8 fuzz tests, 1,000 runs each:** the swap pays exactly the quote; k never decreases on a swap; a round trip never profits; one unit more than the quote always reverts; `getAmountIn` is always enough; deposit then withdraw never profits; donations can't be taken by asking for more than the formula allows.
- **Invariant suite, 256 runs × 64 calls (16,384 calls):** random swaps both ways, deposits, withdrawals, attempts to take tokens for free and time passing, by four actors. It holds:
  - k never decreases on a swap
  - nobody gets tokens for free
  - an LP share's value (`sqrt(k) / supply`) never decreases, because fees raise it and rounding favours the pool
  - reserves equal balances
  - the router holds nothing
  - the 1,000 locked LP tokens stay locked
  - WETH stays fully backed
- **Sepolia fork test** (`BERYVA_FORK_RPC=https://ethereum-sepolia-rpc.publicnode.com forge test --match-path "test/fork/*"`): deploys, seeds and swaps both ways through the real Sepolia WETH9 and Circle USDC. Passed on 2026-10-22.

The app's side: `tests/beryva/swap-amm.test.ts` (the same vectors), `tests/beryva/swap.service.test.ts` (quotes, approval, swap, lock binding, worker refusals, limits, price impact, price moves, reverts, the real payout, linked wallets, history, audit), `tests/components/beryva-swap.test.tsx` (screens).

## Static analysis

**Slither 0.11.6** on `src/` (dependencies, tests and scripts excluded). First run: 14 results, none high or medium.

| Finding | What it was | Outcome |
|---|---|---|
| unused-return: `createPair` in the router | The new pool's address was ignored. | **Fixed.** Kept in a local. |
| missing-zero-check: `BeryvaPair` constructor | Token addresses not checked. The factory already checks them. | **Fixed** anyway (defence in depth). |
| reentrancy-events (forge lint) | `Swap` and `Burn` were emitted after the transfers out. | **Fixed.** Emitted before the transfers. |
| incorrect-equality (4): `amount == 0`, `supply == 0`, `liquidity == 0`, `amountIn == 0` | Strict equality on computed amounts, not on balances an attacker can steer. They are the intended checks. | Accepted. |
| unused-return (2): `sortTokens` second value | Only `token0` is needed. | Accepted. |
| calls-loop (3): `_swap` calls each pool in the path | That's how multi-hop works. The path is the caller's own calldata and gas. | Accepted. |
| low-level-calls: `_sendEth` | Needed to send ETH. The result is checked and reverts on failure. | Accepted. |
| naming-convention: `WETH` | Kept for Uniswap V2 compatibility. | Accepted. |

After the fixes: 11 results, all in the accepted rows above.

**forge lint** on `src/`: style notes (named constants, mixedCase function names such as `addLiquidityETH`, immutables' casing), the `uint112` casts (each is guarded by the overflow check just before it), `block.timestamp` for deadlines (intended), and the same items as Slither. Nothing that changes behaviour.

## Deployment (Sepolia)

Status: **not deployed yet.** The throwaway deployer wallet `0x84857708F2a373afd841c7507db739030bE80b13` (its key is in `.env.local` as `BERYVA_DEPLOYER_PRIVATE_KEY`, never committed) needs Sepolia ETH and test USDC first. Once it's funded, from `contracts/`:

```sh
set -a; source <(grep -E '^(BERYVA_DEPLOYER_PRIVATE_KEY|BERYVA_SEPOLIA_RPC_URL)=' ../.env.local); set +a
export BERYVA_SEPOLIA_RPC_URL=${BERYVA_SEPOLIA_RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}
SEED_ETH_WEI=20000000000000000 SEED_USDC=15000000 forge script script/Deploy.s.sol --rpc-url sepolia --broadcast
```

The seed sets the opening price (`SEED_USDC / SEED_ETH`); pick it from the current ETH price. Then record the factory, router, pair and deploy block in `lib/beryva/swap-config.ts` (`DEPLOYED`) and in the table below. Verify the contracts on Sourcify, which needs no key:

`forge verify-contract <address> src/BeryvaRouter.sol:BeryvaRouter --chain sepolia --verifier sourcify --constructor-args $(cast abi-encode "constructor(address,address)" <factory> 0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9)`

Sepolia Etherscan needs `ETHERSCAN_API_KEY` and `--verifier etherscan`.

| Contract | Address | Verified |
|---|---|---|
| BeryvaFactory | (after deployment) | |
| BeryvaRouter | (after deployment) | |
| ETH/USDC pool (BeryvaPair) | (after deployment) | |
| WETH9 (existing) | `0x7b79995e5f793A07Bc00c21412e50Ecae098E7f9` | yes (Uniswap's Sepolia WETH) |
| Test USDC (Circle, existing) | `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238` | yes |

## What the professional audit must check before any mainnet use

This is a **pause point**. Before any real network:

1. A full audit of all four contracts by an independent firm, including the changes from Uniswap V2: the order of checks, effects and the transfer out in `swap` and `burn`; OpenZeppelin's `ReentrancyGuard` instead of V2's `lock`; the `DEAD` address for the locked minimum; the factory looked up instead of a computed pair address; no flash swaps.
2. Rounding everywhere (mint, burn, quotes), especially with 6- and 18-decimal tokens and very small or very large reserves. Overflow at the `uint112` limits.
3. Token assumptions: what happens with fee-on-transfer, rebasing, ERC-777 or blacklisting tokens (USDC can blacklist an address, which can freeze a pool's USDC).
4. Price manipulation and MEV: whether the app's slippage and impact defaults are safe for real value, and whether any other contract (I-8 escrow, I-9 futures) must never read this pool's price.
5. The lack of admin controls: whether real money needs a pause, and who would hold it.
6. The app side: the key worker's swap checks (`lib/beryva/keys/sign.ts`), exact-amount approvals, deadlines, the relay that only accepts the approved transaction, and linked wallets sending exactly the reviewed call.
7. Formal or symbolic checks of the k invariant (for example Halmos or Certora), on top of the fuzz and invariant tests here.
8. Deployment: the deployer becomes irrelevant after deployment (no admin), but mainnet deployment needs a reviewed script, verified sources, and published addresses.
