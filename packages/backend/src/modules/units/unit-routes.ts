import { Router } from 'express';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authorizePermission } from '@middleware/authorize';
import { Permission } from '@security/permissions';
import { unitController } from './unit-controller';

const router = Router({ mergeParams: true });

router.get('/', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.UNIT_LIST)), asyncHandler(unitController.listUnits.bind(unitController)));
router.post('/', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.UNIT_CREATE)), asyncHandler(unitController.createUnit.bind(unitController)));
router.get('/:id', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.UNIT_READ)), asyncHandler(unitController.getUnit.bind(unitController)));
router.patch('/:id', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.UNIT_UPDATE)), asyncHandler(unitController.updateUnit.bind(unitController)));
router.patch('/:id/status', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.UNIT_MANAGE)), asyncHandler(unitController.updateUnitStatus.bind(unitController)));

export const buildingUnitRouter = Router({ mergeParams: true });
buildingUnitRouter.get('/', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.UNIT_LIST)), asyncHandler(unitController.listUnitsByBuilding.bind(unitController)));

export const unitRouter = router;
