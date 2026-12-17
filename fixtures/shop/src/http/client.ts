export class HttpClient {
  constructor(private readonly base: string) {}

  get(path: string): string {
    return `${this.base}${path}`;
  }
}
