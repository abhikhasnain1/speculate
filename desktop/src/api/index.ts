import { ApiClient, type ApiClientOptions } from './client';
import { createEndpoints, type Endpoints } from './endpoints';

export * from './client';
export * from './endpoints';
export type * from './types';

export interface Api extends Endpoints {
  client: ApiClient;
}

export function createApi(options: ApiClientOptions = {}): Api {
  const client = new ApiClient(options);
  return { client, ...createEndpoints(client) };
}
