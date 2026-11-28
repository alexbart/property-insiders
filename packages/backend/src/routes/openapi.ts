import type { Response } from 'express';
import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yamljs';
import { join } from 'path';
import { logger } from '../middleware/logger';

const router = Router();

let openApiSpec: Record<string, unknown> | null = null;

function loadOpenApiSpec(): Record<string, unknown> {
  if (openApiSpec) {
    return openApiSpec;
  }

  try {
    // openapi.yaml is in the package root (packages/backend/)
    const specPath = join(process.cwd(), 'openapi.yaml');
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const loaded = YAML.load(specPath);
    openApiSpec = loaded as Record<string, unknown>;
    return openApiSpec;
  } catch (error) {
    logger.error({ error }, 'Failed to load OpenAPI spec');
    openApiSpec = {
      openapi: '3.0.0',
      info: {
        title: 'Property Insiders API',
        version: '0.0.1',
        description: 'API documentation for Property Insiders',
      },
      paths: {},
    };
    return openApiSpec;
  }
}

router.get('/openapi.json', (_req, res: Response) => {
  const spec = loadOpenApiSpec();
  res.setHeader('Content-Type', 'application/json');
  res.json(spec);
});

router.use('/docs', swaggerUi.serve, swaggerUi.setup(loadOpenApiSpec(), {
  customCss: '.swagger-ui .topbar { display: none }',
  customSiteTitle: 'Property Insiders API Docs',
  swaggerOptions: {
    persistAuthorization: true,
    displayRequestDuration: true,
  },
}));

router.get('/docs.json', (_req, res: Response) => {
  const spec = loadOpenApiSpec();
  res.setHeader('Content-Type', 'application/json');
  res.json(spec);
});

export { router as openApiRouter };