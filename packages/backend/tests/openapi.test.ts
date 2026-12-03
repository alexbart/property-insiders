import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';

const app = createApp();

describe.each(['/v1/api', '/api'])('Swagger under %s', (prefix) => {
  it('serves the full OpenAPI spec and its legacy alias', async () => {
    const spec = await request(app).get(`${prefix}/openapi.json`).expect(200).expect('Content-Type', /json/);
    expect(spec.body).toMatchObject({
      openapi: '3.0.0',
      paths: { '/health': expect.any(Object), '/auth/me': expect.any(Object) },
    });

    const alias = await request(app).get(`${prefix}/docs.json`).expect(200);
    expect(alias.body).toEqual(spec.body);
  });

  it('serves the documentation page and its same-origin assets', async () => {
    await request(app).get(`${prefix}/docs`).expect(302).expect('Location', `${prefix}/docs/`);
    const page = await request(app).get(`${prefix}/docs/`).expect(200).expect('Content-Type', /html/);
    expect(page.text).toContain('src="swagger-ui-bundle.js"');
    expect(page.text).toContain('href="swagger-ui.css"');
    expect(page.text).toContain('src="swagger-ui-init.js"');
    await request(app).get(`${prefix}/docs/swagger-ui-bundle.js`).expect(200).expect('Content-Type', /javascript/);
    await request(app).get(`${prefix}/docs/swagger-ui.css`).expect(200).expect('Content-Type', /css/);
    const init = await request(app).get(`${prefix}/docs/swagger-ui-init.js`).expect(200).expect('Content-Type', /javascript/);
    expect(init.text).toContain("url: '../openapi.json'");
  });
});
