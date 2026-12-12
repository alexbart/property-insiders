import { raw, Router } from 'express';
import { asyncHandler } from '@middleware/async-handler';
import { AppError } from '@middleware/error-handler';
import { authenticate } from '@middleware/authenticate';
import { authorizeAdmin, authorizePermission } from '@middleware/authorize';
import { Permission } from '@security/permissions';
import { propertyController } from './property-controller';

import { maxPhotoBytes, readPropertyPhoto, removePropertyPhoto, uploadPropertyPhoto } from './property-photos';

const router = Router();
const photoBody = raw({ type: 'image/*', limit: maxPhotoBytes, inflate: false });

router.post('/:id/photos', asyncHandler(authenticate), asyncHandler(authorizeAdmin()),
  asyncHandler(authorizePermission(Permission.PROPERTY_READ, Permission.PROPERTY_UPDATE)),
  (req, res, next) => photoBody(req, res, (error?: { status?: number }) => {
    if (error?.status === 413) return next(new AppError('PHOTO_TOO_LARGE', 'Choose a photo up to 3 MB.', 413));
    if (error?.status === 415) return next(new AppError('UNSUPPORTED_PHOTO_ENCODING', 'Upload the original image file.', 415));
    next(error);
  }), asyncHandler(uploadPropertyPhoto));
router.get('/:id/photos/:photoId', asyncHandler(authenticate), asyncHandler(authorizeAdmin()),
  asyncHandler(authorizePermission(Permission.PROPERTY_READ)), asyncHandler(readPropertyPhoto));
router.delete('/:id/photos/:photoId', asyncHandler(authenticate), asyncHandler(authorizeAdmin()),
  asyncHandler(authorizePermission(Permission.PROPERTY_READ, Permission.PROPERTY_UPDATE)), asyncHandler(removePropertyPhoto));

// Property routes
router.get('/', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.PROPERTY_LIST)), asyncHandler(propertyController.listProperties.bind(propertyController)));
router.post('/', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.PROPERTY_CREATE)), asyncHandler(propertyController.createProperty.bind(propertyController)));
router.get('/:id', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.PROPERTY_READ)), asyncHandler(propertyController.getProperty.bind(propertyController)));
router.patch('/:id', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.PROPERTY_UPDATE)), asyncHandler(propertyController.updateProperty.bind(propertyController)));
router.patch('/:id/status', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.PROPERTY_MANAGE)), asyncHandler(propertyController.updatePropertyStatus.bind(propertyController)));

// Ownership routes
router.get('/:id/owners', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.OWNERSHIP_LIST)), asyncHandler(propertyController.listOwnershipShares.bind(propertyController)));
router.post('/:id/owners', asyncHandler(authenticate), asyncHandler(authorizeAdmin()), asyncHandler(authorizePermission(Permission.OWNERSHIP_CREATE)), asyncHandler(propertyController.addOwnershipShare.bind(propertyController)));
router.patch('/:id/owners/:ownershipId', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.OWNERSHIP_UPDATE)), asyncHandler(propertyController.updateOwnershipShare.bind(propertyController)));
router.patch('/:id/owners/:ownershipId/end', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.OWNERSHIP_DELETE)), asyncHandler(propertyController.endOwnershipShare.bind(propertyController)));

export const propertyRouter = router;
