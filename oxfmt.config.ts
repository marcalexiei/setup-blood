import { defineConfig } from '@marcalexiei/oxfmt-config';

export default defineConfig({
  // release-please writes both, and an empty manifest makes it write compact JSON.
  ignorePatterns: ['**/CHANGELOG.md', 'release-please-manifest.json'],
});
