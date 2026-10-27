/**
 * Phase W-1: Sign-In with Solana messages, in the format Solana wallets
 * (Phantom and others) recognise: EIP-4361's layout with "your Solana
 * account". Wallets that understand it show the site and warn when the
 * domain doesn't match the page asking.
 *
 *   {domain} wants you to sign in with your Solana account:
 *   {address}
 *
 *   {statement}
 *
 *   URI: {uri}
 *   Version: 1
 *   Chain ID: devnet
 *   Nonce: {nonce}
 *   Issued At: {ISO time}
 *   Expiration Time: {ISO time}
 *
 * The server builds the exact text and stores it with the nonce; the
 * signed text must equal it byte for byte. Parsing is a second check.
 */
export const SIWS_CHAIN_ID = "devnet";

export interface SiwsFields {
  domain: string;
  address: string;
  statement: string;
  uri: string;
  version: "1";
  chainId: string;
  nonce: string;
  issuedAt: Date;
  expirationTime: Date;
}

export function createSiwsMessage(f: Omit<SiwsFields, "version" | "chainId"> & { chainId?: string }): string {
  return [
    `${f.domain} wants you to sign in with your Solana account:`,
    f.address,
    "",
    f.statement,
    "",
    `URI: ${f.uri}`,
    "Version: 1",
    `Chain ID: ${f.chainId ?? SIWS_CHAIN_ID}`,
    `Nonce: ${f.nonce}`,
    `Issued At: ${f.issuedAt.toISOString()}`,
    `Expiration Time: ${f.expirationTime.toISOString()}`,
  ].join("\n");
}

const LINE = {
  header: /^(?<domain>[A-Za-z0-9.-]+(?::\d{1,5})?) wants you to sign in with your Solana account:$/,
  address: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  field: /^(?<key>URI|Version|Chain ID|Nonce|Issued At|Expiration Time): (?<value>.+)$/,
};

/** Parses a SIWS message, or null when anything about its shape is off. */
export function parseSiwsMessage(message: string): SiwsFields | null {
  if (message.length > 2000 || message.includes("\r")) return null;
  const lines = message.split("\n");
  if (lines.length !== 11 || lines[2] !== "" || lines[4] !== "") return null;
  const header = LINE.header.exec(lines[0]!);
  if (!header?.groups) return null;
  const address = lines[1]!;
  if (!LINE.address.test(address)) return null;
  const statement = lines[3]!;
  if (!statement || statement.length > 300) return null;
  const fields: Record<string, string> = {};
  const order = ["URI", "Version", "Chain ID", "Nonce", "Issued At", "Expiration Time"];
  for (let i = 0; i < order.length; i++) {
    const m = LINE.field.exec(lines[5 + i]!);
    if (!m?.groups || m.groups.key !== order[i]) return null;
    fields[order[i]!] = m.groups.value!;
  }
  if (fields.Version !== "1") return null;
  // At least 8 letters and digits (EIP-4361); viem's nonces are 96.
  if (!/^[A-Za-z0-9]{8,128}$/.test(fields.Nonce!)) return null;
  const issuedAt = new Date(fields["Issued At"]!);
  const expirationTime = new Date(fields["Expiration Time"]!);
  if (Number.isNaN(issuedAt.getTime()) || Number.isNaN(expirationTime.getTime())) return null;
  return {
    domain: header.groups.domain!,
    address,
    statement,
    uri: fields.URI!,
    version: "1",
    chainId: fields["Chain ID"]!,
    nonce: fields.Nonce!,
    issuedAt,
    expirationTime,
  };
}
