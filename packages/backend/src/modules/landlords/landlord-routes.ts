import { Router } from 'express';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authorizeAdmin, authorizePermission } from '@middleware/authorize';
import { Permission } from '@security/permissions';
import { landlordController } from './landlord-controller';

import { changeLandlordAccount } from './landlord-account';

const router = Router();

router.post('/:id/sign-in', asyncHandler(authenticate), asyncHandler(authorizeAdmin()), asyncHandler(changeLandlordAccount));

router.get('/', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.LANDLORD_LIST)), asyncHandler(landlordController.listLandlords.bind(landlordController)));
router.post('/', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.LANDLORD_CREATE)), asyncHandler(landlordController.createLandlord.bind(landlordController)));
router.get('/:id', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.LANDLORD_READ)), asyncHandler(landlordController.getLandlord.bind(landlordController)));
router.patch('/:id', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.LANDLORD_UPDATE)), asyncHandler(landlordController.updateLandlord.bind(landlordController)));
router.patch('/:id/status', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.LANDLORD_MANAGE)), asyncHandler(landlordController.updateLandlordStatus.bind(landlordController)));

export const landlordRouter = router;
