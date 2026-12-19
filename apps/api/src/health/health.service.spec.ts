import { HealthService } from './health.service.js';

describe('HealthService', () => {
  it('reports the API as ok with no dependency checks yet', () => {
    const health = new HealthService().getHealth();

    expect(health.status).toBe('ok');
    expect(health.service).toBe('api');
    expect(health.checks).toEqual({});
    expect(health.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(Number.isNaN(Date.parse(health.timestamp))).toBe(false);
  });
});
