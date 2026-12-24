import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BaseAdapter } from '../core/adapters/BaseAdapter';
import type { AdapterCommand } from '../core/adapters/EnergyAdapter';
import { dispatchAdapterCommand } from '../core/useEnergyStore';
import { setRuntimeBackendAdapterMode } from '../lib/adapter-mode';

vi.mock('../lib/db', () => ({ nexusDb: { table: vi.fn() }, persistSnapshot: vi.fn() }));

const send = vi.fn(async () => true);

/** A fake adapter. No device and no network is involved. */
class FakeAdapter extends BaseAdapter {
  readonly id = 'fake';
  readonly name = 'Fake';
  readonly capabilities = ['battery'] as never;
  protected _connect = async (): Promise<void> => undefined;
  protected _disconnect = async (): Promise<void> => undefined;
  protected _cleanup = (): void => undefined;
  protected _sendCommand = send as (command: AdapterCommand) => Promise<boolean>;
}

/** A resolved server mode, so that only the battery block is left to stop a command. */
function allowLiveHardware(): void {
  vi.stubEnv('VITE_ADAPTER_MODE', 'live');
  vi.stubEnv('VITE_ALLOW_LIVE_HARDWARE', 'true');
  setRuntimeBackendAdapterMode('mock');
}

const BATTERY: AdapterCommand[] = [
  { type: 'SET_BATTERY_POWER', value: 1500 },
  { type: 'SET_BATTERY_POWER', value: -1500 },
  { type: 'SET_BATTERY_MODE', value: 1 },
];

describe('battery commands', () => {
  beforeEach(() => send.mockClear());
  afterEach(() => {
    vi.unstubAllEnvs();
    setRuntimeBackendAdapterMode('unknown');
  });

  it.each(BATTERY)('no adapter sends $type $value to real hardware', async (command) => {
    allowLiveHardware();
    await expect(
      new FakeAdapter({ name: 'Fake', host: 'localhost', port: 1 }).sendCommand(command),
    ).resolves.toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('other commands still reach the adapter in live mode', async () => {
    allowLiveHardware();
    await new FakeAdapter({ name: 'Fake', host: 'localhost', port: 1 }).sendCommand({
      type: 'SET_HEAT_PUMP_POWER',
      value: 500,
    });
    expect(send).toHaveBeenCalledOnce();
  });

  it('work without live hardware', async () => {
    await new FakeAdapter({ name: 'Fake', host: 'localhost', port: 1 }).sendCommand(
      BATTERY[0] as AdapterCommand,
    );
    expect(send).toHaveBeenCalledOnce();
  });

  it('name the reason when the server controls real hardware', async () => {
    setRuntimeBackendAdapterMode('live');
    await expect(dispatchAdapterCommand(BATTERY[0] as AdapterCommand)).resolves.toMatchObject({
      accepted: false,
      reason: 'battery_blocked_live',
    });
  });
});
