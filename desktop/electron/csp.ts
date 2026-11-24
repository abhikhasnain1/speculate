import { API_SCHEME } from '../src/lib/platform';

export interface CspOptions {
  /** Vite dev server origin (e.g. http://localhost:5173). Only set when running unpackaged against it. */
  devOrigin?: string;
}

/**
 * Content-Security-Policy for app content, sent as a response header (a meta tag cannot carry
 * frame-ancestors and does not cover non-HTML responses). No remote origins in any mode.
 */
export function buildCsp({ devOrigin }: CspOptions = {}): string {
  const dev = devOrigin ? ` ${devOrigin}` : '';
  const devWs = devOrigin ? ` ${devOrigin.replace(/^http/, 'ws')}` : '';
  const directives: string[] = [
    `default-src 'none'`,
    // The React refresh preamble is an inline script, so dev needs 'unsafe-inline'. Never in production.
    `script-src 'self'${devOrigin ? " 'unsafe-inline'" : ''}${dev}`,
    `style-src 'self' 'unsafe-inline'${dev}`,
    `img-src 'self' data: blob:${dev}`,
    `font-src 'self' data:${dev}`,
    `media-src 'self' blob: data:${dev}`,
    `connect-src 'self' ${API_SCHEME}:${dev}${devWs}`,
    `worker-src 'self' blob:`,
    `object-src 'none'`,
    `base-uri 'none'`,
    `form-action 'none'`,
    `frame-ancestors 'none'`,
  ];
  return directives.join('; ');
}
