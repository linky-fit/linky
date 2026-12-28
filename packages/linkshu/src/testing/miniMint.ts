import {
  Amount,
  blindMessage,
  createBlindSignature,
  createNewMintKeys,
  hashToCurve,
  pointFromHex,
  serializeMintKeys,
  unblindSignature,
  type Proof,
} from "@cashu/cashu-ts";
import { Schema } from "effect";

/**
 * An in-memory mint answering cashu-ts's `fetch` with real signatures, for
 * behavior that depends on what the mint signed and when. `intercept` replaces
 * or delays one answer, e.g. to lose it.
 */

const encoder = new TextEncoder();
const yOf = (secret: string): string =>
  hashToCurve(encoder.encode(secret)).toHex(true);

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });

export const nutError = (code: number, detail: string): Response =>
  json({ code, detail }, 400);

const Output = Schema.Struct({
  amount: Schema.Finite,
  B_: Schema.String,
  id: Schema.String,
});
const SwapBody = Schema.Struct({
  inputs: Schema.Array(Schema.Struct({ secret: Schema.String })),
  outputs: Schema.Array(Output),
});
const CheckBody = Schema.Struct({ Ys: Schema.Array(Schema.String) });
const RestoreBody = Schema.Struct({ outputs: Schema.Array(Output) });

interface MiniKeyset {
  readonly unit: string;
  readonly pub: Readonly<Record<string, string>>;
  readonly priv: Readonly<Record<string, Uint8Array>>;
  active: boolean;
}

interface Signature {
  readonly amount: number;
  readonly id: string;
  readonly C_: string;
}

type Intercept = (
  path: string,
  answer: () => Response,
) => Response | Promise<Response> | undefined;

export class MiniMint {
  private readonly keysets = new Map<string, MiniKeyset>();
  private readonly spent = new Set<string>();
  private readonly signed = new Map<string, Signature>();
  readonly nuts: Record<string, unknown> = {
    4: { methods: [], disabled: false },
    5: { methods: [], disabled: false },
    7: { supported: true },
    9: { supported: true },
  };
  intercept: Intercept = () => undefined;

  /** Adds an active keyset, rotating out the unit's current one. */
  addKeyset(unit = "sat"): string {
    for (const keyset of this.keysets.values())
      if (keyset.unit === unit) keyset.active = false;
    const keys = createNewMintKeys(16, undefined, { versionByte: 0, unit });
    this.keysets.set(keys.keysetId, {
      active: true,
      unit,
      pub: serializeMintKeys(keys.pubKeys),
      priv: keys.privKeys,
    });
    return keys.keysetId;
  }

  issue(id: string, amounts: ReadonlyArray<number>, label: string): Proof[] {
    return amounts.map((amount, index) => {
      const secret = `${label}-${index}`;
      const { B_, r } = blindMessage(encoder.encode(secret));
      const { C_ } = createBlindSignature(B_, this.keyOf(id, amount), id);
      const pub = pointFromHex(this.keysets.get(id)?.pub[amount] ?? "");
      return {
        id,
        secret,
        amount: Amount.from(amount),
        C: unblindSignature(C_, r, pub).toHex(true),
      };
    });
  }

  /** Answers requests until the next `vi.unstubAllGlobals`. */
  readonly fetch = async (
    url: string,
    init?: RequestInit,
  ): Promise<Response> => {
    const { pathname } = new URL(url);
    const body: unknown =
      typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const answer = () => this.answer(pathname, body);
    return (await this.intercept(pathname, answer)) ?? answer();
  };

  /** Loses the answer of the next request to `path`, which the mint still handles. */
  loseNextAnswer(path: string, lost: () => Response = networkFailure): void {
    this.onNext(path, (answer) => {
      answer();
      return lost();
    });
  }

  onNext(path: string, handle: (answer: () => Response) => Response): void {
    this.intercept = (requested, answer) => {
      if (requested !== path) return undefined;
      this.intercept = () => undefined;
      return handle(answer);
    };
  }

  private keyOf(id: string, amount: number): Uint8Array {
    const key = this.keysets.get(id)?.priv[amount];
    if (key === undefined) throw new Error(`no key for ${amount} in ${id}`);
    return key;
  }

  private swap(body: unknown): Response {
    const { inputs, outputs } = Schema.decodeUnknownSync(SwapBody)(body);
    if (inputs.some(({ secret }) => this.spent.has(yOf(secret))))
      return nutError(11001, "Token already spent.");
    if (outputs.some(({ id }) => this.keysets.get(id)?.active !== true))
      return nutError(12002, "Keyset is inactive, cannot sign messages.");
    if (outputs.some(({ B_ }) => this.signed.has(B_)))
      return nutError(11005, "outputs have already been signed before.");
    for (const { secret } of inputs) this.spent.add(yOf(secret));
    return json({
      signatures: outputs.map(({ B_, amount, id }) => {
        const { C_ } = createBlindSignature(
          pointFromHex(B_),
          this.keyOf(id, amount),
          id,
        );
        const signature = { amount, id, C_: C_.toHex(true) };
        this.signed.set(B_, signature);
        return signature;
      }),
    });
  }

  private answer(path: string, body: unknown): Response {
    const listed = [...this.keysets].map(([id, keyset]) => ({
      id,
      unit: keyset.unit,
      active: keyset.active,
      input_fee_ppk: 0,
      keys: keyset.pub,
    }));
    if (path === "/v1/info")
      return json({
        name: "Mini mint",
        version: "test",
        pubkey: "02" + "ab".repeat(32),
        contact: [],
        nuts: this.nuts,
      });
    if (path === "/v1/keysets")
      return json({
        keysets: listed.map(({ id, unit, active, input_fee_ppk }) => ({
          id,
          unit,
          active,
          input_fee_ppk,
        })),
      });
    if (path === "/v1/keys")
      return json({ keysets: listed.filter(({ active }) => active) });
    if (path.startsWith("/v1/keys/"))
      return json({ keysets: listed.filter(({ id }) => path.endsWith(id)) });
    if (path === "/v1/swap") return this.swap(body);
    if (path === "/v1/checkstate" && "7" in this.nuts)
      return json({
        states: Schema.decodeUnknownSync(CheckBody)(body).Ys.map((Y) => ({
          Y,
          state: this.spent.has(Y) ? "SPENT" : "UNSPENT",
          witness: null,
        })),
      });
    if (path === "/v1/restore" && "9" in this.nuts) {
      const found = Schema.decodeUnknownSync(RestoreBody)(body).outputs.flatMap(
        (output) => {
          const signature = this.signed.get(output.B_);
          return signature === undefined ? [] : [{ output, signature }];
        },
      );
      return json({
        outputs: found.map(({ output }) => output),
        signatures: found.map(({ signature }) => signature),
      });
    }
    return json({ detail: "Not Found" }, 404);
  }
}

const networkFailure = (): never => {
  throw new TypeError("Failed to fetch");
};

/** A 200 whose connection dies while the body is read. */
export const brokenOffAnswer = (): Response =>
  new Response(
    new ReadableStream({
      start: (controller) => controller.error(new TypeError("network error")),
    }),
    { status: 200 },
  );
