import { Router } from 'express';

const router = Router();

router.get('/', (_req, res) => {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'Audit endpoints are not publicly accessible',
    },
  });
});

export { router as auditRouter };