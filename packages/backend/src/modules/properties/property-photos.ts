import { createHash, randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { AppError, ConflictError, NotFoundError, ValidationError } from '@middleware/error-handler';
import { logger } from '@middleware/logger';
import { auditService } from '@modules/audit/audit.service';
import { ActorType } from '@modules/audit/audit.types';

export const maxPhotoBytes = 3 * 1024 * 1024;
const prefix = 'property-insiders/';
const storagePrefix = 'cloudinary:';
const formats = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;
const photoCountLimit = 20;
const photoContentType = z.enum(['image/jpeg', 'image/png', 'image/webp']);

function cloudinarySettings() {
  const unavailable = new AppError('PHOTO_STORAGE_UNAVAILABLE', 'Property photo storage is not configured.', 503);
  const url = URL.parse(process.env['CLOUDINARY_URL'] ?? '');
  if (url?.protocol !== 'cloudinary:' || !/^[a-zA-Z0-9_-]+$/.test(url.hostname)
      || !url.username || !url.password || url.port || url.search || url.hash || !['', '/'].includes(url.pathname))
    throw unavailable;
  try {
    const key = decodeURIComponent(url.username);
    const secret = decodeURIComponent(url.password);
    if (/[<>]/.test(key + secret)) throw unavailable;
    return { key, secret, endpoint: 'https://api.cloudinary.com/v1_1/' + url.hostname + '/image/' };
  } catch {
    throw unavailable;
  }
}

function signedParams(values: Record<string, string>, config: ReturnType<typeof cloudinarySettings>) {
  const signed = { ...values, timestamp: String(Math.floor(Date.now() / 1000)) };
  const pairs = Object.entries(signed).sort(([left], [right]) => left.localeCompare(right));
  const signature = createHash('sha256').update(pairs.map(([key, value]) => key + '=' + value).join('&') + config.secret).digest('hex');
  return new URLSearchParams([...pairs, ['api_key', config.key], ['signature', signature]]);
}

const transportCodes = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_SOCKET',
  'CERT_HAS_EXPIRED', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
]);

function cloudinaryTransportCode(error: unknown) {
  if (error instanceof Error && error.name === 'TimeoutError') return 'REQUEST_TIMEOUT';
  const cause = error instanceof Error ? error.cause : undefined;
  const code = typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined;
  return typeof code === 'string' && transportCodes.has(code) ? code : 'UNKNOWN_TRANSPORT_ERROR';
}

async function sendToCloudinary(
  action: 'upload' | 'destroy',
  requestId: Request['id'],
  values: Record<string, string>,
  photo?: { data: Buffer; type: string },
) {
  const config = cloudinarySettings();
  const fields = new FormData();
  signedParams(values, config).forEach((value, key) => fields.append(key, value));
  if (photo) fields.append('file', new Blob([new Uint8Array(photo.data)], { type: photo.type }), 'property-photo');
  const failure = new AppError('PHOTO_STORAGE_ERROR', 'Photo storage could not complete the request. Try again.', 502);
  let response: Awaited<ReturnType<typeof fetch>>;
  try {
    response = await fetch(config.endpoint + action, { method: 'POST', body: fields, signal: AbortSignal.timeout(12000) });
  } catch (error) {
    logger.warn({ requestId, action, failureKind: 'transport', transportCode: cloudinaryTransportCode(error) }, 'Cloudinary request failed');
    throw failure;
  }
  if (!response.ok) {
    logger.warn({ requestId, action, failureKind: 'provider_response', providerStatus: response.status }, 'Cloudinary request failed');
    await response.body?.cancel().catch(() => undefined);
    throw failure;
  }
  await response.body?.cancel().catch(() => undefined);
}

function matchesPhoto(data: Buffer, format: (typeof formats)[keyof typeof formats]) {
  if (format === 'jpg') return data.length > 4 && data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (format === 'png') return data.length > 8 && data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  return data.length > 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP';
}

export async function uploadPropertyPhoto(req: Request, res: Response) {
  const id = z.string().cuid().parse(req.params['id']);
  const { name } = z.object({ name: z.string().trim().min(1).max(160).regex(/^[^/\\\p{Cc}]+$/u) }).strict().parse(req.query);
  const contentType = photoContentType.safeParse(req.get('Content-Type'));
  const data: unknown = req.body;
  if (!contentType.success || !Buffer.isBuffer(data) || !matchesPhoto(data, formats[contentType.data]))
    throw new ValidationError('Upload a valid JPEG, PNG, or WebP photo.');
  if (data.length > maxPhotoBytes) throw new AppError('PHOTO_TOO_LARGE', 'Choose a photo up to 3 MB.', 413);
  if (!(await prisma.property.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundError('Property');
  const publicId = prefix + id + '/' + randomUUID();
  await sendToCloudinary('upload', req.id, { public_id: publicId, type: 'authenticated', overwrite: 'false', format: formats[contentType.data] }, { data, type: contentType.data });
  try {
    const saved = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${'property-photo:' + id}, 0))`;
      const state = await tx.propertyMedia.aggregate({ where: { propertyId: id }, _count: true, _max: { sortOrder: true } });
      if (state._count >= photoCountLimit) throw new ConflictError('This property already has 20 photos.');
      const photo = await tx.propertyMedia.create({ data: {
        propertyId: id, storageKey: storagePrefix + publicId, fileName: name,
        contentType: contentType.data, sizeBytes: data.length,
        isPrimary: state._count === 0, sortOrder: (state._max.sortOrder ?? -1) + 1,
      } });
      await auditService.logInTransaction(tx, {
        requestId: req.id, userId: req.user!.id, actorType: ActorType.USER,
        action: 'PROPERTY_PHOTO_UPLOADED', entity: 'Property', entityId: id, newValues: { photoId: photo.id },
      });
      return photo;
    });
    res.status(201).json(saved);
  } catch (error) {
    await sendToCloudinary('destroy', req.id, { public_id: publicId, type: 'authenticated' }).catch(() => undefined);
    throw error;
  }
}

export async function readPropertyPhoto(req: Request, res: Response) {
  const { id, photoId } = z.object({ id: z.string().cuid(), photoId: z.string().cuid() }).parse(req.params);
  const photo = await prisma.propertyMedia.findFirst({ where: { id: photoId, propertyId: id } });
  if (!photo) throw new NotFoundError('Property photo');
  await sendPropertyPhoto(res, photo);
}

export async function sendPropertyPhoto(
  res: Response,
  photo: { propertyId: string; storageKey: string; contentType: string },
  publicDisplay = false,
) {
  if (!photo.storageKey.startsWith(storagePrefix + prefix + photo.propertyId + '/')) throw new NotFoundError('Property photo');
  const contentType = photoContentType.safeParse(photo.contentType);
  if (!contentType.success) throw new NotFoundError('Property photo');
  const format = formats[contentType.data];
  const config = cloudinarySettings();
  const query = signedParams({
    public_id: photo.storageKey.slice(storagePrefix.length), format, type: 'authenticated',
    expires_at: String(Math.floor(Date.now() / 1000) + 120),
  }, config);
  let bytes: Buffer;
  let responseType: string = photo.contentType;
  try {
    const result = await fetch(config.endpoint + 'download?' + query.toString(), { signal: AbortSignal.timeout(12000) });
    if (!result.ok) throw new Error('Unavailable');
    bytes = Buffer.from(await result.arrayBuffer());
    if (bytes.byteLength > maxPhotoBytes || !matchesPhoto(bytes, format)) throw new Error('Invalid image');
    if (publicDisplay) {
      const { default: sharp } = await import('sharp');
      bytes = await sharp(bytes, { limitInputPixels: 24_000_000 })
        .rotate()
        .resize({ width: 1280, height: 960, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();
      responseType = 'image/webp';
    }
  } catch {
    throw new AppError('PHOTO_STORAGE_ERROR', 'The photo could not be loaded.', 502);
  }
  res.set('Cache-Control', 'private, no-store').type(responseType).send(bytes);
}

export async function removePropertyPhoto(req: Request, res: Response) {
  const { id, photoId } = z.object({ id: z.string().cuid(), photoId: z.string().cuid() }).parse(req.params);
  const photo = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${'property-photo:' + id}, 0))`;
    const row = await tx.propertyMedia.findFirst({ where: { id: photoId, propertyId: id } });
    if (!row?.storageKey.startsWith(storagePrefix + prefix + id + '/')) throw new NotFoundError('Property photo');
    await tx.propertyMedia.delete({ where: { id: row.id } });
    if (row.isPrimary) {
      const next = await tx.propertyMedia.findFirst({
        where: { propertyId: id, storageKey: { startsWith: storagePrefix + prefix + id + '/' } },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      });
      if (next) await tx.propertyMedia.update({ where: { id: next.id }, data: { isPrimary: true } });
    }
    await auditService.logInTransaction(tx, {
      requestId: req.id, userId: req.user!.id, actorType: ActorType.USER,
      action: 'PROPERTY_PHOTO_REMOVED', entity: 'Property', entityId: id, oldValues: { photoId: row.id },
    });
    return row;
  });
  // Removing the association prevents all further gallery access, even if private storage is temporarily unavailable.
  await sendToCloudinary('destroy', req.id, { public_id: photo.storageKey.slice(storagePrefix.length), type: 'authenticated' })
    .catch(() => logger.warn({ propertyId: id, photoId, storageKey: photo.storageKey }, 'Private property photo needs storage cleanup'));
  res.sendStatus(204);
}
