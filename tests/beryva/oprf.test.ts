import { describe, expect, it } from "vitest";
import { __oprfTest, newOprfKey, oprfBlind, oprfEvaluate, oprfFinalize } from "@/lib/beryva/oprf";
import { fromHex, toHex, utf8 } from "@/lib/beryva/keys/bytes";

// Phase I-4: RFC 9497 appendix A.1.1 (ristretto255-SHA512, OPRF mode), test vectors 1 and 2.
const skSm = fromHex("5ebcea5ee37023ccb9fc2d2019f9d7737be85591ae8652ffa9ef0f4d37063b0e");
const blind = __oprfTest.scalarFromBytesLE(fromHex("64d37aed22a27f5191de1c1d69fadb899d8862b58eb4220029e036ec4c1f6706"));

describe("OPRF (RFC 9497 vectors)", () => {
  it.each([
    [
      "00",
      "609a0ae68c15a3cf6903766461307e5c8bb2f95e7e6550e1ffa2dc99e412803c",
      "7ec6578ae5120958eb2db1745758ff379e77cb64fe77b0b2d8cc917ea0869c7e",
      "527759c3d9366f277d8c6020418d96bb393ba2afb20ff90df23fb7708264e2f3ab9135e3bd69955851de4b1f9fe8a0973396719b7912ba9ee8aa7d0b5e24bcf6",
    ],
    [
      "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a",
      "da27ef466870f5f15296299850aa088629945a17d1f5b7f5ff043f76b3c06418",
      "b4cbf5a4f1eeda5a63ce7b77c7d23f461db3fcab0dd28e4e17cecb5c90d02c25",
      "f4a74c9c592497375e796aa837e907b1a045d34306a749db9f34221f7e750cb4f2a6413a6bf6fa5e19ba6348eb673934a722a7ede2e7621306d18951e7cf2c73",
    ],
  ])("input %s", (input, blinded, evaluated, output) => {
    const b = oprfBlind(fromHex(input), blind);
    expect(toHex(b.blindedElement)).toBe(blinded);
    const z = oprfEvaluate(skSm, b.blindedElement);
    expect(toHex(z)).toBe(evaluated);
    expect(toHex(oprfFinalize(fromHex(input), blind, z))).toBe(output);
  });
});

describe("OPRF in BitKorra", () => {
  it("the same PIN gives the same result with the same key, whatever the blind; another key or PIN gives another", () => {
    const key = newOprfKey();
    const pin = utf8("483920");
    const run = (k: Uint8Array, input: Uint8Array) => {
      const b = oprfBlind(input);
      return toHex(oprfFinalize(input, b.blind, oprfEvaluate(k, b.blindedElement)));
    };
    const first = run(key, pin);
    expect(run(key, pin)).toBe(first);
    expect(run(newOprfKey(), pin)).not.toBe(first);
    expect(run(key, utf8("483921"))).not.toBe(first);
  });

  it("the server never sees the input: two blindings of one PIN look unrelated", () => {
    const pin = utf8("111111");
    expect(toHex(oprfBlind(pin).blindedElement)).not.toBe(toHex(oprfBlind(pin).blindedElement));
  });

  it("refuses malformed and identity elements", () => {
    expect(() => oprfEvaluate(newOprfKey(), new Uint8Array(32))).toThrow();
    expect(() => oprfEvaluate(newOprfKey(), new Uint8Array(32).fill(0xff))).toThrow();
  });
});
