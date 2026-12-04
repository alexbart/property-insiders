import { Router } from 'express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yamljs';
import { logger } from '../middleware/logger';

const router = Router();
let openApiSpec: Record<string, unknown> | undefined;

router.get(['/openapi.json', '/docs.json'], (_req, res) => {
  try {
    // Keep the path relative to this module for Vercel's file tracer and for
    // both src/routes and dist/routes, regardless of the launch directory.
    openApiSpec ??= YAML.parse(readFileSync(join(__dirname, '../../openapi.yaml'), 'utf8')) as Record<string, unknown>;
    res.json(openApiSpec);
  } catch (error) {
    logger.error({ error }, 'Failed to load OpenAPI spec');
    res.status(503).json({ error: { code: 'OPENAPI_UNAVAILABLE', message: 'API documentation is unavailable' } });
  }
});

router.get('/docs', (req, res) => {
  if (!req.path.endsWith('/')) {
    res.redirect(`${req.baseUrl}/docs/`);
    return;
  }

  res.type('html').send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Property Insiders API Docs</title>
  <link rel="stylesheet" href="swagger-ui.css">
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="swagger-ui-bundle.js"></script>
  <script src="swagger-ui-init.js"></script>
</body>
</html>`);
});

// Serve explicit API routes so the assets travel through the same Vercel
// function and rewrites as the documentation page.
router.get('/docs/swagger-ui.css', (_req, res) => {
  res.type('css').send(readFileSync(require.resolve('swagger-ui-dist/swagger-ui.css')));
});

router.get('/docs/swagger-ui-bundle.js', (_req, res) => {
  res.type('js').send(readFileSync(require.resolve('swagger-ui-dist/swagger-ui-bundle.js')));
});

router.get('/docs/swagger-ui-init.js', (_req, res) => {
  res.type('js').send(`SwaggerUIBundle({
    url: '../openapi.json',
    dom_id: '#swagger-ui',
    displayRequestDuration: true
  });`);
});

export { router as openApiRouter };
