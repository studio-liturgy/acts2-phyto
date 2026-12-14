// Stands in for the Worker runtime's "cloudflare:workers" in tests
// (vitest.config.ts), which only exists inside a Worker.
export class DurableObject {
  constructor(
    protected ctx: unknown,
    protected env: unknown,
  ) {}
}
