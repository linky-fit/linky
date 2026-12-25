import { makeRelaySockets } from "./relaySocket";

class FakeWebSocket extends EventTarget {
  static readonly OPEN = 1;
  readyState = 1;
  readonly url: string;
  constructor(url: string) {
    super();
    this.url = url;
  }
  send(): void {}
  close(): void {
    this.readyState = 2;
  }
}

const REQ = '["REQ","sub:1",{}]';

const open = () => {
  const silent: string[] = [];
  const { RelaySocket, checkAfterWakeup } = makeRelaySockets((url) =>
    silent.push(url),
  );
  const connect = () => new RelaySocket("wss://relay.test");
  return { connect, socket: connect(), checkAfterWakeup, silent };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeWebSocket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("gives up a socket only when nothing at all arrives after a send", () => {
  const { socket, silent } = open();
  for (let request = 0; request < 10; request++) {
    socket.send(REQ);
    vi.advanceTimersByTime(9_000);
    socket.dispatchEvent(new Event("message"));
  }
  vi.advanceTimersByTime(60_000);
  expect(silent).toEqual([]);

  socket.send(REQ);
  vi.advanceTimersByTime(10_000);
  expect(silent).toEqual(["wss://relay.test"]);
});

it("lets a message through that takes a slow link longer than the first socket waited", () => {
  const { connect, socket, silent } = open();
  socket.send(REQ);
  vi.advanceTimersByTime(10_000);
  socket.close();
  expect(silent).toHaveLength(1);

  const next = connect();
  next.send(REQ);
  vi.advanceTimersByTime(19_000);
  next.dispatchEvent(new Event("message"));
  vi.advanceTimersByTime(60_000);
  expect(silent).toHaveLength(1);
});

it("replaces a dead socket just as fast at every network change", () => {
  const { connect, socket, checkAfterWakeup, silent } = open();
  for (let current = socket, change = 1; change <= 3; change++) {
    checkAfterWakeup();
    vi.advanceTimersByTime(10_000);
    expect(silent).toHaveLength(change);
    current.close();
    current = connect();
  }
});

it("never gives up the connection that replaced a closed socket", () => {
  const { socket, checkAfterWakeup, silent } = open();
  socket.send(REQ);
  socket.close();
  socket.send(REQ);
  checkAfterWakeup();
  vi.advanceTimersByTime(60_000);
  expect(silent).toEqual([]);
});
