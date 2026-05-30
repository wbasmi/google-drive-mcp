// Tool registry: re-exports the per-domain registration functions so the
// server entry point can wire every tool group with a single import.

export { registerReadTools } from './read.js';
export { registerWriteTools } from './write.js';
export { registerSyncTools } from './sync.js';
