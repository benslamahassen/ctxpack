import { HttpClient } from "./client.js";

export async function withRetry(client: HttpClient, path: string): Promise<string> {
  return client.get(path);
}
