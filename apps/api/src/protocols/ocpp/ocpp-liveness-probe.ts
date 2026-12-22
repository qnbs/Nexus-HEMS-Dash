import { WebSocket } from 'ws';

export type ProbeResult = 'alive' | 'dead' | 'aborted';

/** Pings a connection and waits briefly for any sign of life. Concurrent callers share one probe. */
export class OcppLivenessProbe {
  private readonly running = new Map<
    WebSocket,
    { result: Promise<ProbeResult>; abort: () => void }
  >();

  constructor(private readonly timeoutMs: number) {}

  check(ws: WebSocket): Promise<ProbeResult> {
    const existing = this.running.get(ws);
    if (existing) return existing.result;
    if (ws.readyState !== WebSocket.OPEN) return Promise.resolve('dead');

    let finish: (result: ProbeResult) => void = () => undefined;
    const result = new Promise<ProbeResult>((resolve) => {
      let settled = false;
      const onAlive = (): void => finish('alive');
      const onClose = (): void => finish('dead');
      const timer = setTimeout(() => {
        // After an event-loop stall the answer may already be readable: poll I/O before deciding.
        setImmediate(() => finish('dead'));
      }, this.timeoutMs);
      finish = (outcome) => {
        // The deferred timeout can run after an answer, when a newer probe may own the map entry.
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ws.off('pong', onAlive);
        ws.off('message', onAlive);
        ws.off('close', onClose);
        this.running.delete(ws);
        resolve(outcome);
      };
      ws.on('pong', onAlive);
      ws.on('message', onAlive);
      ws.on('close', onClose);
    });
    this.running.set(ws, { result, abort: () => finish('aborted') });
    ws.ping();
    return result;
  }

  abortAll(): void {
    for (const { abort } of [...this.running.values()]) abort();
  }
}
