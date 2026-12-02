/**
 * Boot smoke test: compiles the FULL AppModule graph and initialises a Nest
 * application, so any unresolved dependency-injection wiring (a service
 * injecting a provider its module cannot see) fails the test gate instead of
 * crashing the deployed API at startup. Added after the first Railway deploy
 * (2026-12-02) crashed on exactly that: NumberingService was not visible to
 * the transaction modules because FoundationModule was not global.
 *
 * No database is touched: DbService's pg Pool connects lazily, and no
 * provider runs queries during init.
 */
describe('AppModule wiring (boot smoke test)', () => {
  it('resolves every provider in the module graph', async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'smoke-test-secret';
    process.env.DATABASE_URL =
      process.env.DATABASE_URL || 'postgres://smoke:smoke@localhost:5432/smoke';
    const { Test } = await import('@nestjs/testing');
    const { AppModule } = await import('./app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();
    await app.close();
  }, 60000);
});
