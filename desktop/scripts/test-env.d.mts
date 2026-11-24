export type PortName =
  | 'dev'
  | 'composeMock'
  | 'composeReal'
  | 'zines'
  | 'observe'
  | 'observeReal'
  | 'observeTypes'
  | 'observeFilters'
  | 'observeWords'
  | 'shellMock'
  | 'shellReal'
  | 'sweep'
  | 'perfMock'
  | 'perfReal'
  | 'shots'
  | 'screens'
  | 'visual'
  | 'engine';
export const portOffset: number;
export function port(name: PortName): number;
export function allPorts(): number[];
export function shotsDir(sub?: string): string;
