import { Option } from "effect";
import { describe, expect, it } from "vitest";
import { makeWalletOps } from "./opQueue";

const gate = <A>(value: A) => {
  let open = () => {};
  const opened = new Promise<A>((resolve) => {
    open = () => resolve(value);
  });
  return { open, task: () => opened };
};

describe("wallet operation queue", () => {
  it("queues receives behind each other and drops payments meanwhile", async () => {
    const ops = makeWalletOps(() => {});
    const order: string[] = [];
    const receive = gate("receive");

    const first = ops.runQueuedTask(async () => {
      order.push("first started");
      return receive.task();
    });
    const second = ops.runQueuedTask(async () => {
      order.push("second started");
      return "second";
    });
    await Promise.resolve();
    const payment = await ops.runExclusiveTask(async () => "paid");
    receive.open();

    expect(await Promise.all([first, second])).toEqual(["receive", "second"]);
    expect(order).toEqual(["first started", "second started"]);
    expect(payment).toEqual(Option.none());
  });

  it("rejects with the task's error and frees the queue", async () => {
    const ops = makeWalletOps(() => {});
    const failure = new Error("mint down");

    await expect(
      ops.runExclusiveTask(() => Promise.reject(failure)),
    ).rejects.toBe(failure);
    await expect(ops.runQueuedTask(() => Promise.reject(failure))).rejects.toBe(
      failure,
    );
    expect(await ops.runExclusiveTask(async () => "next")).toEqual(
      Option.some("next"),
    );
  });

  it("holds back an app update for both exclusive and queued operations until they settle", async () => {
    const held: Promise<void>[] = [];
    const ops = makeWalletOps(
      () => {},
      (work) => held.push(work),
    );
    const payment = gate("paid");
    const paying = ops.runExclusiveTask(payment.task);
    await new Promise((resolve) => setTimeout(resolve));
    expect(held).toHaveLength(1);
    let paymentReleased = false;
    void held[0]?.then(() => {
      paymentReleased = true;
    });
    await Promise.resolve();
    expect(paymentReleased).toBe(false);
    payment.open();
    await Promise.all([paying, held[0]]);
    expect(paymentReleased).toBe(true);

    const receive = gate("receive");
    let released = false;
    const first = ops.runQueuedTask(receive.task);
    const waiting = ops.runQueuedTask(async () => "retried", {
      background: true,
    });
    void Promise.all(held).then(() => {
      released = true;
    });
    await new Promise((resolve) => setTimeout(resolve));

    expect(held).toHaveLength(3);
    expect(released).toBe(false);
    receive.open();
    await Promise.all([first, waiting, ...held]);
    expect(released).toBe(true);
  });

  it("waits for acquireWalletWorkGuard before starting either operation path and aborts if rejected", async () => {
    let grantGuard: () => void = () => {
      throw new Error("expected pending guard");
    };
    let guardReleaseCount = 0;
    const started: string[] = [];
    const changes: boolean[] = [];
    const ops = makeWalletOps(
      (running) => changes.push(running),
      () => {},
      () =>
        new Promise<() => void>((resolve) => {
          grantGuard = () =>
            resolve(() => {
              guardReleaseCount += 1;
            });
        }),
    );

    const queued = ops.runQueuedTask(async () => {
      started.push("queued");
      return "ok";
    });
    await new Promise((resolve) => setTimeout(resolve));
    expect(started).toEqual([]);
    grantGuard();
    expect(await queued).toBe("ok");
    expect(guardReleaseCount).toBe(1);

    const rejectedOps = makeWalletOps(
      (running) => changes.push(running),
      () => {},
      () => Promise.reject(new Error("wipe pending")),
    );
    await expect(
      rejectedOps.runExclusiveTask(async () => {
        started.push("exclusive-blocked");
        return "nope";
      }),
    ).rejects.toThrow("wipe pending");
    expect(started).toEqual(["queued"]);
    expect(changes.at(-1)).toBe(false);
  });
});
