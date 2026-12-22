/**
 * Shared dead-letter queue writer for backend protocol adapters.
 * All adapters append to DEAD_LETTER_QUEUE_PATH — enforce one global line cap.
 */

import type { ProtocolType } from '@nexus-hems/shared-types';
import { appendDurableLine } from '../data/durable-log.js';
import { DEAD_LETTER_QUEUE_PATH } from '../runtime-paths.js';

export const MAX_PROTOCOL_DLQ_LINES = 10_000;

let protocolDlqLineCount = 0;

export interface ProtocolDlqEntry {
  ts: number;
  source: string;
  rawPayload: string;
  error: string;
  protocol: ProtocolType;
}

export function writeToProtocolDLQ(entry: ProtocolDlqEntry): void {
  if (protocolDlqLineCount >= MAX_PROTOCOL_DLQ_LINES) return;
  protocolDlqLineCount++;
  if (protocolDlqLineCount === MAX_PROTOCOL_DLQ_LINES) {
    console.warn('[ProtocolDLQ] Line cap reached; further dead letters are dropped until restart');
  }
  setImmediate(() => {
    appendDurableLine('dead_letter', DEAD_LETTER_QUEUE_PATH, entry);
  });
}

/** Test-only reset — not for production use. */
export function resetProtocolDlqLineCountForTests(): void {
  protocolDlqLineCount = 0;
}
