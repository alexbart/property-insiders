import { Router } from 'express';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authorizePermission, authorizeRole } from '@middleware/authorize';
import { Permission, RoleName } from '@security/permissions';
import { tenantController } from './tenant-controller';

const router = Router();
router.use(asyncHandler(authenticate));
router.get(
  '/me',
  asyncHandler(tenantController.getOwnProfile.bind(tenantController))
);

// No staff-to-property assignment model exists in this slice.
router.use(asyncHandler(authorizeRole(RoleName.ADMIN)));

router.get(
  '/',
  asyncHandler(authorizePermission(Permission.TENANT_LIST)),
  asyncHandler(tenantController.listTenants.bind(tenantController))
);
router.post(
  '/',
  asyncHandler(authorizePermission(Permission.TENANT_CREATE)),
  asyncHandler(tenantController.createTenant.bind(tenantController))
);
router.get(
  '/:id',
  asyncHandler(authorizePermission(Permission.TENANT_READ)),
  asyncHandler(tenantController.getTenant.bind(tenantController))
);
router.get(
  '/:id/audit',
  asyncHandler(
    authorizePermission(Permission.TENANT_READ, Permission.AUDIT_READ)
  ),
  asyncHandler(tenantController.listHistory.bind(tenantController))
);
router.patch(
  '/:id',
  asyncHandler(authorizePermission(Permission.TENANT_UPDATE)),
  asyncHandler(tenantController.updateTenant.bind(tenantController))
);
router.patch(
  '/:id/status',
  asyncHandler(authorizePermission(Permission.TENANT_MANAGE)),
  asyncHandler(tenantController.updateTenantStatus.bind(tenantController))
);
router.get(
  '/:id/documents',
  asyncHandler(authorizePermission(Permission.TENANT_DOCUMENT_READ)),
  asyncHandler(tenantController.listTenantDocuments.bind(tenantController))
);
router.post(
  '/:id/documents',
  asyncHandler(authorizePermission(Permission.TENANT_DOCUMENT_MANAGE)),
  asyncHandler(tenantController.createTenantDocument.bind(tenantController))
);
router.delete(
  '/:id/documents/:documentId',
  asyncHandler(authorizePermission(Permission.TENANT_DOCUMENT_MANAGE)),
  asyncHandler(tenantController.deleteTenantDocument.bind(tenantController))
);
router.post(
  '/:id/link-account',
  asyncHandler(authorizePermission(Permission.TENANT_MANAGE)),
  asyncHandler(tenantController.linkAccount.bind(tenantController))
);
router.delete(
  '/:id/link-account',
  asyncHandler(authorizePermission(Permission.TENANT_MANAGE)),
  asyncHandler(tenantController.unlinkAccount.bind(tenantController))
);

export const tenantRouter = router;
