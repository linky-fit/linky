import { makeRelaySockets } from "./relaySocket";

class FakeWebSocket extends EventTarget {
  readonly url: string;
  onopen: (() => void) | null = null;
  constructor(url: string) {
    super();
    this.url = url;
  }
  send(): void {}
  close(): void {
    closed.push(this);
  }
}

let closed: FakeWebSocket[] = [];

const setup = () => {
  const silent: string[] = [];
  const { RelaySocket, askAll } = makeRelaySockets((url) => silent.push(url));
  const connect = (openedInMs = 100) => {
    const socket = new RelaySocket("wss://relay.test");
    socket.onopen = () => {};
    vi.advanceTimersByTime(openedInMs);
    socket.dispatchEvent(new Event("open"));
    return socket;
  };
  return { RelaySocket, connect, askAll, silent };
};

beforeEach(() => {
  closed = [];
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeWebSocket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("keeps a connection as long as anything arrives within 35 s of a keepalive", () => {
  const { connect, silent } = setup();
  const socket = connect();
  vi.advanceTimersByTime(29_000);
  for (let keepalive = 0; keepalive < 10; keepalive++) {
    vi.advanceTimersByTime(28_999);
    socket.dispatchEvent(new Event("message"));
    vi.advanceTimersByTime(1);
  }
  expect(silent).toEqual([]);

  vi.advanceTimersByTime(35_000);
  expect(silent).toEqual(["wss://relay.test"]);
});

it("closes every dead connection 35 s after a wakeup", () => {
  const { connect, askAll, silent } = setup();
  connect();
  connect();
  askAll();
  vi.advanceTimersByTime(34_000);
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

it.each([
  { openedInMs: 2_000, silentForMs: 40_000 },
  { openedInMs: 5_000, silentForMs: 60_000 },
])(
  "gives a connection that took $openedInMs ms to open $silentForMs ms to finish a large message",
  ({ openedInMs, silentForMs }) => {
    const { connect, askAll, silent } = setup();
    connect(openedInMs);
    askAll();
    vi.advanceTimersByTime(silentForMs - 1);
    expect(silent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(silent).toHaveLength(1);
  },
);

it("closes a socket that opens after the pool gave up on it, and leaves its replacement alone", () => {
  const { RelaySocket, silent } = setup();
  const socket = new RelaySocket("wss://relay.test");
  socket.dispatchEvent(new Event("open"));
  expect(closed).toEqual([socket]);
  vi.advanceTimersByTime(120_000);
  expect(silent).toEqual([]);
});
