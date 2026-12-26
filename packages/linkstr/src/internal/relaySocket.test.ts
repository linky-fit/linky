import { makeRelaySockets } from "./relaySocket";

class FakeWebSocket extends EventTarget {
  readonly url: string;
  constructor(url: string) {
    super();
    this.url = url;
  }
  send(): void {}
  close(): void {}
}

const MINUTE = 60_000;

const setup = () => {
  const silent: string[] = [];
  const { RelaySocket, checkAfterWakeup } = makeRelaySockets((url) =>
    silent.push(url),
  );
  const connect = () => {
    const socket = new RelaySocket("wss://relay.test");
    socket.dispatchEvent(new Event("open"));
    return socket;
  };
  return { connect, checkAfterWakeup, silent };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeWebSocket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("keeps a connection as long as anything arrives within 20 s of a keepalive", () => {
  const { connect, silent } = setup();
  const socket = connect();
  vi.advanceTimersByTime(29_000);
  for (let keepalive = 0; keepalive < 10; keepalive++) {
    vi.advanceTimersByTime(19_000);
    socket.dispatchEvent(new Event("message"));
    vi.advanceTimersByTime(10_000);
  }
  expect(silent).toEqual([]);

  vi.advanceTimersByTime(20_000);
  expect(silent).toEqual(["wss://relay.test"]);
});

it("closes a dead connection 10 s after a wakeup, but a relay closed that fast has 20 s for five minutes", () => {
  const { connect, checkAfterWakeup, silent } = setup();
  connect();
  checkAfterWakeup();
  vi.advanceTimersByTime(10_000);
  expect(silent).toHaveLength(1);

  const slow = connect();
  for (let wakeup = 0; wakeup < 10; wakeup++) {
    checkAfterWakeup();
    vi.advanceTimersByTime(19_000);
    slow.dispatchEvent(new Event("message"));
  }
  expect(silent).toHaveLength(1);

  vi.setSystemTime(Date.now() + 5 * MINUTE);
  checkAfterWakeup();
  vi.advanceTimersByTime(10_000);
  expect(silent).toHaveLength(2);
});

it("never gives up the connection that replaced a closed socket", () => {
  const { connect, checkAfterWakeup, silent } = setup();
  const socket = connect();
  checkAfterWakeup();
  socket.close();
  checkAfterWakeup();
  vi.advanceTimersByTime(MINUTE);
  expect(silent).toEqual([]);
});
