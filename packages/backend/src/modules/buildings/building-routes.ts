import { Router } from 'express';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authorizePermission } from '@middleware/authorize';
import { Permission } from '@security/permissions';
import { buildingController } from './building-controller';

const router = Router({ mergeParams: true });

router.get('/', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.BUILDING_LIST)), asyncHandler(buildingController.listBuildings.bind(buildingController)));
router.post('/', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.BUILDING_CREATE)), asyncHandler(buildingController.createBuilding.bind(buildingController)));
router.get('/:id', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.BUILDING_READ)), asyncHandler(buildingController.getBuilding.bind(buildingController)));
router.patch('/:id', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.BUILDING_UPDATE)), asyncHandler(buildingController.updateBuilding.bind(buildingController)));
router.patch('/:id/status', asyncHandler(authenticate), asyncHandler(authorizePermission(Permission.BUILDING_MANAGE)), asyncHandler(buildingController.updateBuildingStatus.bind(buildingController)));

export const buildingRouter = router;
