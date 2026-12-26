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

const setup = () => {
  const silent: string[] = [];
  const { RelaySocket, askAll } = makeRelaySockets((url) => silent.push(url));
  const connect = () => {
    const socket = new RelaySocket("wss://relay.test");
    socket.dispatchEvent(new Event("open"));
    return socket;
  };
  return { connect, askAll, silent };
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

it("closes every dead connection 20 s after a wakeup", () => {
  const { connect, askAll, silent } = setup();
  connect();
  connect();
  askAll();
  vi.advanceTimersByTime(19_000);
  expect(silent).toEqual([]);
  vi.advanceTimersByTime(1_000);
  expect(silent).toHaveLength(2);
});

it("never gives up the connection that replaced a closed socket", () => {
  const { connect, askAll, silent } = setup();
  const socket = connect();
  askAll();
  socket.close();
  askAll();
  vi.advanceTimersByTime(60_000);
  expect(silent).toEqual([]);
});
