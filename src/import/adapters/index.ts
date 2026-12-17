// Adapter registry. The import route picks an adapter by id, or sniffs the
// file with each detect(). The generic column-mapping fallback lands later.
import type { BankAdapter } from '../types';
import { n26Adapter } from './n26';

export const ADAPTERS: BankAdapter[] = [n26Adapter];

export function adapterById(id: string): BankAdapter | undefined {
  return ADAPTERS.find((a) => a.id === id);
}

/** First adapter whose header matches the file, if any. */
export function detectAdapter(bytes: Uint8Array): BankAdapter | undefined {
  return ADAPTERS.find((a) => a.detect(bytes));
}
