import { raw, Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authorizeAdmin } from '@middleware/authorize';
import { AppError, ValidationError } from '@middleware/error-handler';
import { applyImport, previewImport } from './import-service';
import { convertLegacy, csvColumns, makeWorkbook, parseRows } from './formats';

const router = Router();
const formatParam = z.enum(['csv', 'xlsx']);
const upload = raw({ type: 'application/octet-stream', limit: '2mb', inflate: false });
const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function file(req: Request) {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new ValidationError('Choose a nonempty Excel or CSV file');
  return req.body;
}

async function readable<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new ValidationError('The file could not be read. Check the format and template headers.');
  }
}

function sendWorkbook(res: Response, bytes: Buffer, name: string) {
  res.set('Cache-Control', 'no-store').type(xlsxType).attachment(name).send(bytes);
}

router.use(asyncHandler(authenticate), asyncHandler(authorizeAdmin()));
router.get('/template/:format', asyncHandler(async (req, res) => {
  if (formatParam.parse(req.params['format']) === 'csv') {
    res.type('text/csv').attachment('property-insiders-import.csv').send(csvColumns.join(',') + '\r\n');
    return;
  }
  sendWorkbook(res, await makeWorkbook(), 'property-insiders-import.xlsx');
}));
router.post('/convert', upload, asyncHandler(async (req, res) => {
  const { rows, skipped } = await readable(() => convertLegacy(file(req)));
  if (skipped.length) throw new ValidationError(`Could not identify legacy headings in: ${skipped.slice(0, 8).join(', ')}`);
  sendWorkbook(res, await makeWorkbook(rows), 'property-insiders-review.xlsx');
}));
router.post('/preview/:format', upload, asyncHandler(async (req, res) => {
  const format = formatParam.parse(req.params['format']);
  const rows = await readable(() => parseRows(format, file(req)));
  res.set('Cache-Control', 'no-store').json(await previewImport(rows));
}));
router.post('/apply/:format', upload, asyncHandler(async (req, res) => {
  const format = formatParam.parse(req.params['format']);
  const rows = await readable(() => parseRows(format, file(req)));
  res.status(201).json(await applyImport(rows, { id: req.user!.id, requestId: req.id }));
}));

export const bulkImportRouter = router;
