// Vite plugin for the Electron main-process build. When the packaging build sets SPECULATE_STRIP_MOCK=1 the MSW mock
// engine (src/mock/node.ts and everything it pulls in) is replaced by a stub, so a shipped main.cjs contains no mock.
// Development, test and e2e builds leave the variable unset and keep the mock.
const STUB_ID = '\0speculate-mock-stub';
const MOCK_ENTRY = /[/\\]src[/\\]mock[/\\]node(\.ts)?$/;

export const STUB_SOURCE =
  "export function startMockServer() { throw new Error('The mock engine is not part of this build.'); }\n";

export function stripMock(enabled = process.env.SPECULATE_STRIP_MOCK === '1') {
  return {
    name: 'speculate-strip-mock',
    enforce: 'pre',
    resolveId(source) {
      if (!enabled) return null;
      if (MOCK_ENTRY.test(source)) return STUB_ID;
      return null;
    },
    load(id) {
      return enabled && id === STUB_ID ? STUB_SOURCE : null;
    },
  };
}
