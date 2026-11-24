import { HttpResponse, http } from 'msw';
import type { RequestHandler } from 'msw';
import { MockEngine, type MockOptions, type MockResponse } from './engine';

export function toResponse(r: MockResponse): Response {
  if (r.binary) {
    return new HttpResponse(r.binary.bytes as unknown as BodyInit, {
      status: r.status,
      headers: { 'content-type': r.binary.contentType, ...r.binary.headers },
    });
  }
  return HttpResponse.json((r.body ?? {}) as Record<string, unknown>, { status: r.status });
}

/** One catch-all handler for /v2/* on any origin: the MockEngine owns routing, validation and state. */
export function createHandlers(engine: MockEngine): RequestHandler[] {
  return [
    http.all('*/v2/*', async ({ request }) => {
      const url = new URL(request.url);
      let body: unknown = null;
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        const text = await request.text();
        if (text.length > 0) {
          try {
            body = JSON.parse(text);
          } catch {
            return toResponse(
              engine.err('invalid_json', 'The request body is not valid JSON.', 422),
            );
          }
        }
      }
      return toResponse(engine.handle(request.method, url.pathname + url.search, body));
    }),
  ];
}

export function createMock(options: MockOptions = {}): {
  engine: MockEngine;
  handlers: RequestHandler[];
} {
  const engine = new MockEngine(options);
  return { engine, handlers: createHandlers(engine) };
}
