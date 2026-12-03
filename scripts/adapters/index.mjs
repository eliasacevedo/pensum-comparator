// Adapter registry. To support another university, add an adapter module
// (see scripts/adapters/uasd.mjs for the contract) and register it here.
import uasd from './uasd.mjs';

const adapters = new Map([uasd].map((a) => [a.id.toUpperCase(), a]));

export function getAdapter(university) {
  return adapters.get(String(university || '').toUpperCase()) || null;
}

export const adapterIds = () => [...adapters.values()].map((a) => a.id);
