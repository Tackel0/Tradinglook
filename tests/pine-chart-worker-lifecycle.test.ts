import { PineWorkerEngine } from "@luxalgo/vela-pinets";
import { expect, it, vi } from "vitest";

it("drops library replies that arrive after the chart's Pine worker has closed", async () => {
  let receive: ((event: { data: unknown }) => void) | undefined;
  const worker = {
    postMessage: vi.fn<(message: unknown) => void>(),
    addEventListener: (_type: "message", listener: (event: { data: unknown }) => void) => { receive = listener; },
    terminate: vi.fn(),
  };
  const createWorker = vi.fn(() => worker);
  let returnLibrary!: (source: string) => void;
  const importResolver = vi.fn(() => new Promise<string>((resolve) => { returnLibrary = resolve; }));
  const engine = new PineWorkerEngine({ createWorker, importResolver });
  const prepared = engine.prepare('indicator("Lifecycle")', "test");
  receive?.({ data: { kind: "prepared", reqId: 1, prepared: { inputs: [] } } });
  await prepared;

  receive?.({ data: { kind: "resolveImport", reqId: 2, path: "local/Example/1", info: {} } });
  expect(importResolver).toHaveBeenCalledOnce();
  engine.terminate();
  returnLibrary('library("Example")');
  await Promise.resolve();
  await Promise.resolve();

  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(createWorker).toHaveBeenCalledOnce();
  expect(worker.postMessage).toHaveBeenCalledTimes(1);
});

it("does not emit spurious indicator failures during deliberate terminate()", async () => {
  const worker = {
    postMessage: vi.fn<(message: unknown) => void>(),
    addEventListener: vi.fn(),
    terminate: vi.fn(),
  };
  const engine = new PineWorkerEngine({ createWorker: () => worker as never });
  const prepareRejected = vi.fn();
  void engine.prepare('indicator("Pending")', "pending").catch(prepareRejected);
  const onError = vi.fn();
  engine.execute(
    {
      source: 'indicator("Live")',
      instanceId: "live",
      bars: [],
      symbol: "BTCUSDT",
      timeframe: "1m",
      mode: "live",
    } as never,
    { onModel: vi.fn(), onError } as never,
  );

  engine.terminate();
  await Promise.resolve();
  await Promise.resolve();

  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(prepareRejected).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
});
