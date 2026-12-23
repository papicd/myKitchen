import { jest } from '@jest/globals';

// Jest does not inject the `jest` global for native ESM tests; expose it so specs can keep using it.
Object.assign(globalThis, { jest });
