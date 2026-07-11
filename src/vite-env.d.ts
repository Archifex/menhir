/// <reference types="vite/client" />

/**
 * Minimal ambient declaration for the sim CLI's use of `process.argv`,
 * avoiding a full @types/node dependency for one field.
 */
declare const process: { argv: string[] };
