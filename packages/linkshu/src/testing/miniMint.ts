import {
  createBlindSignature,
  createNewMintKeys,
  hashToCurve,
  pointFromHex,
  serializeMintKeys,
} from "@cashu/cashu-ts";
import { Schema } from "effect";

const encoder = new TextEncoder();
const yOf = (secret: string): string =>
  hashToCurve(encoder.encode(secret)).toHex(true);

const nutError = (code: number, detail: string): Response =>
  Response.json({ code, detail }, { status: 400 });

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

type Reply = (answer: () => Response) => Response;

/** An in-memory mint that signs the real cashu-ts client's requests. */
export class MiniMint {
  private readonly keysets = new Map<string, MiniKeyset>();
  private readonly spent = new Set<string>();
  private readonly signed = new Map<string, Signature>();
  private readonly nuts = {
    4: { methods: [], disabled: false },
    5: { methods: [], disabled: false },
    7: { supported: true },
    9: { supported: true },
  };
  private readonly replies = new Map<string, Reply>();

  /** Adds an active keyset, rotating out the unit's current one. */
  addKeyset(unit = "sat"): string {
    for (const keyset of this.keysets.values())
      if (keyset.unit === unit) keyset.active = false;
    const keys = createNewMintKeys(4, undefined, { versionByte: 0, unit });
    this.keysets.set(keys.keysetId, {
      active: true,
      unit,
      pub: serializeMintKeys(keys.pubKeys),
      priv: keys.privKeys,
    });
    return keys.keysetId;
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
    const reply = this.replies.get(pathname);
    this.replies.delete(pathname);
    return reply ? reply(answer) : answer();
  };

  onNext(path: string, reply: Reply): void {
    this.replies.set(path, reply);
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
    return Response.json({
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
      return Response.json({
        name: "Mini mint",
        version: "test",
        pubkey: "02" + "ab".repeat(32),
        contact: [],
        nuts: this.nuts,
      });
    if (path === "/v1/keysets")
      return Response.json({
        keysets: listed.map(({ id, unit, active, input_fee_ppk }) => ({
          id,
          unit,
          active,
          input_fee_ppk,
        })),
      });
    if (path === "/v1/keys")
      return Response.json({ keysets: listed.filter(({ active }) => active) });
    if (path.startsWith("/v1/keys/"))
      return Response.json({
        keysets: listed.filter(({ id }) => path.endsWith(id)),
      });
    if (path === "/v1/swap") return this.swap(body);
    if (path === "/v1/checkstate")
      return Response.json({
        states: Schema.decodeUnknownSync(CheckBody)(body).Ys.map((Y) => ({
          Y,
          state: this.spent.has(Y) ? "SPENT" : "UNSPENT",
          witness: null,
        })),
      });
    if (path === "/v1/restore") {
      const found = Schema.decodeUnknownSync(RestoreBody)(body).outputs.flatMap(
        (output) => {
          const signature = this.signed.get(output.B_);
          return signature === undefined ? [] : [{ output, signature }];
        },
      );
      return Response.json({
        outputs: found.map(({ output }) => output),
        signatures: found.map(({ signature }) => signature),
      });
    }
    throw new Error(`Unexpected request to ${path}`);
  }
}
