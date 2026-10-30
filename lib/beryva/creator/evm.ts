import { decodeEventLog, encodeAbiParameters, encodeFunctionData, erc20Abi, getAddress, keccak256, parseAbi, type Hex } from "viem";
import { SEPOLIA_CREATOR_CONTRACTS } from "@/lib/beryva/creator/config";
import { walletAsset } from "@/lib/beryva/networks";

/**
 * Phase W-2: the Sepolia contracts BerylTips and BerylPaidPosts
 * (contracts/src). tests/beryva/creator-evm.test.ts checks these ABIs
 * against forge's build output.
 *
 * Every call is built from an intent (what the person reviewed), and the
 * key worker and the server check a transaction by building the intent's
 * call again and comparing it byte for byte (sameCreatorCall).
 */
export const TIPS_ABI = parseAbi([
  "function tipEth(address creator, bytes32 ref) payable",
  "function tipToken(address creator, uint256 amount, bytes32 ref)",
  "function feeBps() view returns (uint16)",
  "function treasury() view returns (address)",
  "event TipSent(address indexed tipper, address indexed creator, address indexed token, uint256 amount, uint256 fee, bytes32 ref)",
]);

export const POSTS_ABI = parseAbi([
  "function registerPost(bytes32 postId, uint256 price, uint8 currency) returns (bytes32 key)",
  "function updatePrice(bytes32 key, uint256 newPrice)",
  "function setSalesOpen(bytes32 key, bool open)",
  "function buyWithEth(bytes32 key) payable",
  "function buyWithToken(bytes32 key, uint256 maxPrice)",
  "function postKey(address creator, bytes32 postId) pure returns (bytes32)",
  "function posts(bytes32 key) view returns (address creator, bool open, uint8 currency, uint64 sales, uint256 price)",
  "function hasAccess(bytes32 key, address buyer) view returns (bool)",
  "function feeBps() view returns (uint16)",
  "function treasury() view returns (address)",
  "event PostRegistered(bytes32 indexed key, address indexed creator, bytes32 postId, uint8 currency, uint256 price)",
  "event PriceChanged(bytes32 indexed key, uint256 oldPrice, uint256 newPrice)",
  "event SalesStatusChanged(bytes32 indexed key, bool open)",
  "event PostPurchased(bytes32 indexed key, address indexed creator, address indexed buyer, address token, uint256 price, uint256 fee)",
]);

export const tipsContract = () => getAddress(SEPOLIA_CREATOR_CONTRACTS.tips);
export const postsContract = () => getAddress(SEPOLIA_CREATOR_CONTRACTS.paidPosts);
const usdc = () => getAddress(walletAsset("USDC")!.tokenAddress!);

/** BerylPaidPosts.postKey: keccak256(abi.encode(creator, postId)). */
export function evmPostKey(creator: string, postId: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "address" }, { type: "bytes32" }], [getAddress(creator), postId]));
}

/** BerylPaidPosts.Currency: 0 = ETH, 1 = TOKEN (USDC). */
export const currencyOf = (asset: "ETH" | "USDC") => (asset === "ETH" ? 0 : 1);

export type EvmCreatorIntent =
  | { action: "tip"; asset: "ETH" | "USDC"; payer: string; creator: string; amount: string; reference: Hex }
  | { action: "buy"; asset: "ETH" | "USDC"; payer: string; key: Hex; price: string }
  | { action: "approve"; payer: string; spender: "tips" | "paidPosts"; amount: string }
  | { action: "register"; asset: "ETH" | "USDC"; creator: string; postId: Hex; price: string }
  | { action: "set_price"; creator: string; key: Hex; price: string }
  | { action: "set_open"; creator: string; key: Hex; open: boolean };

export interface EvmCall {
  to: `0x${string}`;
  data: Hex;
  value: bigint;
}

export const evmSignerOf = (i: EvmCreatorIntent) => (i.action === "tip" || i.action === "buy" || i.action === "approve" ? i.payer : i.creator);

export function buildCreatorCall(i: EvmCreatorIntent): EvmCall {
  switch (i.action) {
    case "tip":
      return i.asset === "ETH"
        ? { to: tipsContract(), value: BigInt(i.amount), data: encodeFunctionData({ abi: TIPS_ABI, functionName: "tipEth", args: [getAddress(i.creator), i.reference] }) }
        : { to: tipsContract(), value: 0n, data: encodeFunctionData({ abi: TIPS_ABI, functionName: "tipToken", args: [getAddress(i.creator), BigInt(i.amount), i.reference] }) };
    case "buy":
      return i.asset === "ETH"
        ? { to: postsContract(), value: BigInt(i.price), data: encodeFunctionData({ abi: POSTS_ABI, functionName: "buyWithEth", args: [i.key] }) }
        : { to: postsContract(), value: 0n, data: encodeFunctionData({ abi: POSTS_ABI, functionName: "buyWithToken", args: [i.key, BigInt(i.price)] }) };
    case "approve":
      return {
        to: usdc(),
        value: 0n,
        data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [i.spender === "tips" ? tipsContract() : postsContract(), BigInt(i.amount)] }),
      };
    case "register":
      return { to: postsContract(), value: 0n, data: encodeFunctionData({ abi: POSTS_ABI, functionName: "registerPost", args: [i.postId, BigInt(i.price), currencyOf(i.asset)] }) };
    case "set_price":
      return { to: postsContract(), value: 0n, data: encodeFunctionData({ abi: POSTS_ABI, functionName: "updatePrice", args: [i.key, BigInt(i.price)] }) };
    case "set_open":
      return { to: postsContract(), value: 0n, data: encodeFunctionData({ abi: POSTS_ABI, functionName: "setSalesOpen", args: [i.key, i.open] }) };
  }
}

/** Is this call exactly the intent's call: the same contract, the same bytes, the same ETH? */
export function sameCreatorCall(call: { to: string | null | undefined; data: Hex | undefined; value: bigint | undefined }, i: EvmCreatorIntent): boolean {
  const want = buildCreatorCall(i);
  if (!call.to || getAddress(call.to) !== want.to) return false;
  return (call.data ?? "0x").toLowerCase() === want.data.toLowerCase() && (call.value ?? 0n) === want.value;
}

/** True for a call to one of the creator contracts, or a USDC approval for one of them. */
export function isCreatorCallTarget(to: string, data: Hex | undefined): boolean {
  const target = getAddress(to);
  if (target === tipsContract() || target === postsContract()) return true;
  if (target !== usdc() || !data || data.length < 74) return false;
  // approve(address,uint256): selector 0x095ea7b3, then the spender.
  if (data.slice(0, 10).toLowerCase() !== "0x095ea7b3") return false;
  const spender = getAddress(`0x${data.slice(34, 74)}`);
  return spender === tipsContract() || spender === postsContract();
}

export type EvmCreatorEvent =
  | { name: "TipSent"; tipper: string; creator: string; token: string; amount: bigint; fee: bigint; ref: Hex }
  | { name: "PostPurchased"; key: Hex; creator: string; buyer: string; token: string; price: bigint; fee: bigint }
  | { name: "PostRegistered"; key: Hex; creator: string; postId: Hex; currency: number; price: bigint }
  | { name: "PriceChanged"; key: Hex; oldPrice: bigint; newPrice: bigint }
  | { name: "SalesStatusChanged"; key: Hex; open: boolean };

/** A log of one of the two contracts, decoded; null for anything else. */
export function decodeCreatorLog(log: { address: string; topics: Hex[]; data: Hex }): EvmCreatorEvent | null {
  const from = getAddress(log.address);
  const abi = from === tipsContract() ? TIPS_ABI : from === postsContract() ? POSTS_ABI : null;
  if (!abi || log.topics.length === 0) return null;
  try {
    const d = decodeEventLog({ abi, topics: log.topics as [Hex, ...Hex[]], data: log.data });
    const a = d.args as Record<string, unknown>;
    switch (d.eventName) {
      case "TipSent":
        return { name: "TipSent", tipper: getAddress(a.tipper as string), creator: getAddress(a.creator as string), token: getAddress(a.token as string), amount: a.amount as bigint, fee: a.fee as bigint, ref: a.ref as Hex };
      case "PostPurchased":
        return { name: "PostPurchased", key: a.key as Hex, creator: getAddress(a.creator as string), buyer: getAddress(a.buyer as string), token: getAddress(a.token as string), price: a.price as bigint, fee: a.fee as bigint };
      case "PostRegistered":
        return { name: "PostRegistered", key: a.key as Hex, creator: getAddress(a.creator as string), postId: a.postId as Hex, currency: Number(a.currency), price: a.price as bigint };
      case "PriceChanged":
        return { name: "PriceChanged", key: a.key as Hex, oldPrice: a.oldPrice as bigint, newPrice: a.newPrice as bigint };
      case "SalesStatusChanged":
        return { name: "SalesStatusChanged", key: a.key as Hex, open: a.open as boolean };
      default:
        return null;
    }
  } catch {
    return null;
  }
}
