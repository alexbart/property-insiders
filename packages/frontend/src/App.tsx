import { InspectionHandoversPage } from '@/features/inspections/InspectionHandoversPage';
import { ListingEnquiriesInbox, ListingEnquiriesRouteGuard } from '@/features/properties/ListingEnquiries';
import { AdminListings, PublicCatalogue } from '@/features/properties/PublicListings';
import { DepositDeductionPage } from '@/features/leases/DepositDeductionPage';
import { TenantNoticesPage } from '@/features/tenants/TenantNoticesPage';
import { MaintenanceCalendarPage } from '@/features/operational-dashboard/MaintenanceCalendarPage';
import { OperationalDashboardPage } from '@/features/operational-dashboard/OperationalDashboardPage';
import { InspectionsPage } from '@/features/inspections/InspectionsPage';
import { VendorRegistryPage } from '@/features/vendors/VendorPages';
import { OperationsAssignmentsPage, WorkOrdersPage } from '@/features/work-orders/WorkOrdersPage';
import { MaintenancePage } from '@/features/maintenance/MaintenancePage';
import { Routes, Route, Navigate, useSearchParams } from 'react-router-dom';
import { AgreementAdministrationPage, AgreementGate, AgreementsPage } from '@/features/agreements/AgreementsPage';
import { AuthProvider } from '@/features/auth/AuthContext';
import { ProtectedRoute, PublicOnlyRoute, PermissionRoute } from '@/components/auth/ProtectedRoute';
import { Layout } from '@/components/ui/Layout';
import { HealthPage } from '@/features/health/HealthPage';
import { LoginPage } from '@/features/auth/LoginPage';
import { ForgotPasswordPage } from '@/features/auth/ForgotPasswordPage';
import { ProfilePage } from '@/features/auth/ProfilePage/ProfilePage';
import { UsersPage } from '@/features/users/UsersPage';
import { UserDetailPage } from '@/features/users/UserDetailPage';
import { UserEditPage } from '@/features/users/UserEditPage';
import { RolesPage } from '@/features/roles/RolesPage';
import { RoleDetailPage } from '@/features/roles/RoleDetailPage';
import { HelpPage } from '@/features/help/HelpPage';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { ApprovalsPage } from '@/features/approvals/ApprovalsPage';
import { AssignedPropertiesPage, AssignedPropertyPage, OfficerScopeAdminPage } from '@/features/officer-scope/OfficerScopePages';
import { PortfolioPage } from '@/features/portfolio/PortfolioPage';
import { ForbiddenPage } from '@/pages/ForbiddenPage';
import { NotFoundPage } from '@/components/ui/NotFoundPage';
import { ComingSoonPage } from '@/pages/ComingSoonPage';
import { LeasesPage } from '@/features/leases/LeasesPage';
import { LeaseDetailPage } from '@/features/leases/LeaseDetailPage';
import { LeaseCreatePage, LeaseEditPage, LeaseRenewalPage } from '@/features/leases/LeaseForm';
import { AuditLogsPage } from '@/features/audit/AuditLogsPage';
import { CompanySettingsPage } from '@/features/settings/CompanySettingsPage';
import { Eye } from 'lucide-react';
import { FinancialLedgerPage } from '@/features/finance/FinancialLedgerPage';
import { ReceiptsPage } from '@/features/finance/ReceiptsPage';
import { FinancialEvidencePage } from '@/features/finance/FinancialEvidencePage';
import { FinancialCorrectionsPage } from '@/features/finance/FinancialCorrectionsPage';
import { PenaltyManagementPage } from '@/features/finance/PenaltyManagementPage';
import { AttributionReviewPage } from '@/features/finance/AttributionReviewPage';
import { LandlordActivityPage } from '@/features/finance/LandlordActivityPage';
import { FormerOwnerDisclosurePage } from '@/features/finance/FormerOwnerDisclosurePage';
import { FinancialReportingPage } from '@/features/finance/FinancialReportingPage';
import { ArrearsPage } from '@/features/finance/ArrearsPage';
import { RentCollectionsPage } from '@/features/finance/RentCollectionsPage';
import { myFollowUpsPath, rentCollectionsPath } from '@/features/finance/rent-collections-config';
import { MpesaCapturePage, MpesaPaymentDetailPage, MpesaPaymentsPage } from '@/features/finance/MpesaPaymentsPage';
import { DarajaSandboxPage, darajaSandboxPath } from '@/features/finance/DarajaSandboxPage';
import { GarbageFeePreviewPage } from '@/features/finance/GarbageFeePreviewPage';
import { BillingRunDetailPage, BillingRunsPage, RentBillingPage } from '@/features/finance/RentBillingPage';
import { LandlordGrantsPage } from '@/features/landlords/LandlordGrantsPage';
import { LandlordsPage } from '@/features/landlords/LandlordsPage';
import { LandlordDetailPage } from '@/features/landlords/LandlordDetailPage';
import { LandlordCreatePage } from '@/features/landlords/LandlordCreatePage';
import { LandlordEditPage } from '@/features/landlords/LandlordEditPage';
import { PropertiesPage } from '@/features/properties/PropertiesPage';
import { BulkImportPage } from '@/features/properties/BulkImportPage';
import { PropertyDetailPage } from '@/features/properties/PropertyDetailPage';
import { PropertyCreatePage } from '@/features/properties/PropertyCreatePage';
import { PropertyEditPage } from '@/features/properties/PropertyEditPage';
import { BuildingsPage } from '@/features/buildings/components/BuildingsPage';
import { BuildingDetailPage } from '@/features/buildings/components/BuildingDetailPage';
import { BuildingCreatePage } from '@/features/buildings/components/BuildingCreatePage';
import { BuildingEditPage } from '@/features/buildings/components/BuildingEditPage';
import { UnitsPage } from '@/features/units/components/UnitsPage';
import { WaterMeterPropertiesPage, WaterMetersPage } from '@/features/water-meters/WaterMetersPage';
import { UnitDetailPage } from '@/features/units/components/UnitDetailPage';
import { UnitCreatePage } from '@/features/units/components/UnitCreatePage';
import { UnitEditPage } from '@/features/units/components/UnitEditPage';

import { TenantsPage } from '@/features/tenants/components/TenantsPage';
import { TenantDetailPage } from '@/features/tenants/components/TenantDetailPage';
import { TenantCreatePage } from '@/features/tenants/components/TenantCreatePage';
import { TenantEditPage } from '@/features/tenants/components/TenantEditPage';
import { OwnTenantPage } from '@/features/tenants/components/OwnTenantPage';

function OperationalRecordPage({workflow}:{workflow:'maintenance'|'inspection'}){
  const [query]=useSearchParams();
  const record=query.get('open');
  return workflow==='maintenance'
    ? <MaintenancePage staff initialRecordId={record} />
    : <InspectionsPage initialRecordId={record} />;
}

export function App(): JSX.Element {
  return (
    <Routes>
      <Route path="/browse" element={<PublicCatalogue />} />
      <Route path="/browse/:id" element={<PublicCatalogue />} />
      <Route path="*" element={<StaffApplication />} />
    </Routes>
  );
}

function StaffApplication(): JSX.Element {
  return (
    <AuthProvider>
      <Layout>
        <Routes>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/health" element={<HealthPage />} />
          <Route path="/api/docs" element={<Navigate to="/api/docs" replace />} />

          {/* Public routes */}
          <Route element={<PublicOnlyRoute />}>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/auth/activate" element={<ForgotPasswordPage key="activate" purpose="activation" />} />
            <Route path="/auth/forgot-password" element={<ForgotPasswordPage />} />
          </Route>

          <Route element={<AgreementGate />}>
          {/* Protected routes - no specific permission required beyond authentication */}
          <Route element={<ProtectedRoute />}>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path={rentCollectionsPath} element={<RentCollectionsPage />} />
            <Route path={myFollowUpsPath} element={<RentCollectionsPage mine />} />
            <Route path="/property-maintenance" element={<MaintenancePage key="property-maintenance" staff readOnly />} />
            <Route path="/deposit-deductions" element={<DepositDeductionPage />} />
            <Route element={<ListingEnquiriesRouteGuard />}>
              <Route path="/listing-enquiries" element={<ListingEnquiriesInbox />} />
            </Route>
            <Route path="/agreements" element={<AgreementsPage />} />
            <Route path="/inspection-handovers" element={<InspectionHandoversPage />} />
            <Route element={<PermissionRoute permission="system:admin" role="ADMIN" />}>
              <Route path="/agreement-administration" element={<AgreementAdministrationPage />} />
            </Route>
            <Route path="/approvals" element={<ApprovalsPage />} />
            <Route path="/water-meters/:propertyId" element={<WaterMetersPage />} />
            <Route element={<PermissionRoute permission="officer-property:read" role="OPERATIONS_OFFICER" />}>
              <Route path="/assigned-properties" element={<AssignedPropertiesPage />} />
              <Route path="/assigned-properties/:id" element={<AssignedPropertyPage />} />
            </Route>
            <Route element={<PermissionRoute permission="system:admin" role="ADMIN" />}>
              <Route path="/officer-scope" element={<OfficerScopeAdminPage />} />
            </Route>
            <Route path="/help" element={<HelpPage />} />
            <Route path="/portfolio" element={<PortfolioPage />} />
            <Route path="/portfolio/:reportType" element={<PortfolioPage />} />
            <Route path="/profile" element={<ProfilePage />} />

            {/* User Management - requires user:read */}
            <Route element={<PermissionRoute permission="user:read" />}>
              <Route path="/users" element={<UsersPage />} />
              <Route path="/users/:id" element={<UserDetailPage />} />
              <Route path="/users/:id/edit" element={<UserEditPage />} />
            </Route>

            {/* Roles & Permissions - requires role:read */}
            <Route element={<PermissionRoute permission="role:read" />}>
              <Route path="/roles" element={<RolesPage />} />
              <Route path="/roles/:id" element={<RoleDetailPage />} />
            </Route>

            {/* Settings - requires system:admin */}
            <Route element={<PermissionRoute permission="system:admin" />}>
              <Route path="/settings" element={<CompanySettingsPage />} />
            </Route>
          </Route>

          {/* Protected routes for Property Management modules - placeholder pages */}
          <Route element={<ProtectedRoute />}>
            {/* Properties - requires property:read */}
            <Route element={<PermissionRoute permission="property:read" />}>
              <Route path="/properties" element={<PropertiesPage />} />
              <Route path="/properties/bulk-import" element={<BulkImportPage />} />
              <Route path="/properties/create" element={<PropertyCreatePage />} />
              <Route path="/properties/:id" element={<PropertyDetailPage />} />
              <Route path="/properties/:id/edit" element={<PropertyEditPage />} />

              {/* Buildings - nested under property */}
              <Route path="/properties/:propertyId/buildings" element={<BuildingsPage />} />
              <Route path="/properties/:propertyId/buildings/create" element={<BuildingCreatePage />} />
              <Route path="/properties/:propertyId/buildings/:id" element={<BuildingDetailPage />} />
              <Route path="/properties/:propertyId/buildings/:id/edit" element={<BuildingEditPage />} />

              {/* Units - nested under property */}
              <Route path="/properties/:propertyId/units" element={<UnitsPage />} />
              <Route path="/properties/:propertyId/units/create" element={<UnitCreatePage />} />
              <Route path="/properties/:propertyId/units/:id" element={<UnitDetailPage />} />
              <Route path="/properties/:propertyId/units/:id/edit" element={<UnitEditPage />} />

              {/* Units - nested under building */}
              <Route path="/properties/:propertyId/buildings/:buildingId/units" element={<UnitsPage />} />
              <Route path="/properties/:propertyId/buildings/:buildingId/units/create" element={<UnitCreatePage />} />
            </Route>

            {/* Landlords - requires landlord:read */}
            <Route element={<PermissionRoute permission="finance:landlord_grant_review" role="ADMIN" />}>
              <Route path="/landlords/:id/financial-grants" element={<LandlordGrantsPage />} />
            </Route>
            <Route element={<PermissionRoute permission="landlord:read" />}>
              <Route path="/landlords" element={<LandlordsPage />} />
              <Route path="/landlords/create" element={<LandlordCreatePage />} />
              <Route path="/landlords/:id" element={<LandlordDetailPage />} />
              <Route path="/landlords/:id/edit" element={<LandlordEditPage />} />
            </Route>

            {/* Tenants - requires tenant:read */}
            <Route path="/tenants/me" element={<OwnTenantPage />} />
            <Route element={<PermissionRoute permission="tenant:read" role="ADMIN" />}>
              <Route path="/tenants" element={<TenantsPage />} />
              <Route path="/tenants/create" element={<TenantCreatePage />} />
              <Route path="/tenants/:id" element={<TenantDetailPage />} />
              <Route path="/tenants/:id/edit" element={<TenantEditPage />} />
            </Route>

            {/* Finance - requires finance:read */}
            <Route element={<PermissionRoute permission="lease:list" />}>
              <Route path="/leases" element={<LeasesPage />} />
            </Route>
            <Route element={<PermissionRoute permission="lease:read" />}>
              <Route path="/leases/:id" element={<LeaseDetailPage />} />
            </Route>
            <Route element={<PermissionRoute permission="lease:create" role="ADMIN" />}>
              <Route path="/leases/create" element={<LeaseCreatePage />} />
            </Route>
            <Route element={<PermissionRoute permission="lease:update" role="ADMIN" />}>
              <Route path="/leases/:id/edit" element={<LeaseEditPage />} />
            </Route>
            <Route element={<PermissionRoute permission="lease:renew" role="ADMIN" />}>
              <Route path="/leases/:id/renew" element={<LeaseRenewalPage />} />
            </Route>

            <Route element={<PermissionRoute permission="finance:read" />}>
              <Route path="/finance" element={<FinancialLedgerPage />} />
            </Route>
            <Route element={<PermissionRoute permission="finance:receipt_read" />}>
              <Route path="/finance/receipts" element={<ReceiptsPage />} />
            </Route>
            <Route element={<PermissionRoute permission="finance:evidence_read" role="ADMIN" />}>
              <Route path="/finance/corrections" element={<FinancialCorrectionsPage />} />
              <Route path="/finance/evidence-reviews" element={<FinancialEvidencePage />} />
            </Route>
            <Route element={<PermissionRoute permission="finance:penalty_preview" role="ADMIN" />}>
              <Route path="/finance/penalties" element={<PenaltyManagementPage />} />
            </Route>
            <Route element={<PermissionRoute permission="finance:attribution_read" role="ADMIN" />}>
              <Route path="/finance/attribution" element={<AttributionReviewPage />} />
            </Route>
            <Route element={<PermissionRoute permission="finance:former_owner_inspect" role="ADMIN" />}>
              <Route path="/finance/former-owner-disclosures" element={<FormerOwnerDisclosurePage />} />
            </Route>
            <Route path="/landlord/finance" element={<LandlordActivityPage />} />
            <Route element={<PermissionRoute permission="finance:dashboard_read" role="ADMIN" />}>
              <Route path="/finance/dashboard" element={<FinancialReportingPage key="dashboard" />} />
            </Route>
            <Route element={<PermissionRoute permission="finance:statement_read" role="ADMIN" />}>
              <Route path="/finance/statements" element={<FinancialReportingPage key="statement" statement />} />
            </Route>
            <Route element={<PermissionRoute permission="finance:arrears_read" role="ADMIN" />}>
              <Route path="/finance/arrears" element={<ArrearsPage />} />
            </Route>
            <Route element={<PermissionRoute permission="finance:payment_read" role="ADMIN" />}>
              <Route path="/finance/mpesa" element={<MpesaPaymentsPage />} />
              <Route path={darajaSandboxPath} element={<DarajaSandboxPage />} />
              <Route path={darajaSandboxPath + '/:id'} element={<DarajaSandboxPage />} />
              <Route path="/finance/mpesa/:id" element={<MpesaPaymentDetailPage />} />
            </Route>
            <Route element={<PermissionRoute permission="finance:payment_capture" role="ADMIN" />}>
              <Route path="/finance/mpesa/new" element={<MpesaCapturePage />} />
              <Route path="/finance/mpesa/:id/replace" element={<MpesaCapturePage replacement />} />
            </Route>
            <Route element={<PermissionRoute permission="finance:billing_preview" role="ADMIN" />}>
              <Route path="/finance/billing" element={<RentBillingPage />} />
              <Route path="/finance/garbage-fee" element={<GarbageFeePreviewPage />} />
            </Route>
            <Route element={<PermissionRoute permission="finance:billing_read" role="ADMIN" />}>
              <Route path="/finance/billing/runs" element={<BillingRunsPage />} />
              <Route path="/finance/billing/runs/:id" element={<BillingRunDetailPage />} />
            </Route>

            <Route element={<PermissionRoute permission="maintenance:read" role="ADMIN" />}>
              <Route path="/maintenance" element={<OperationalRecordPage key="staff-maintenance" workflow="maintenance" />} />
            </Route>
            <Route path="/water-meters" element={<WaterMeterPropertiesPage />} />
            <Route element={<PermissionRoute permission="lease:terminate" role="ADMIN" />}>
              <Route path="/tenant-notices" element={<TenantNoticesPage key="staff" staff />} />
            </Route>
            <Route element={<PermissionRoute permission="maintenance:own" role="TENANT" />}>
              <Route path="/my-notices" element={<TenantNoticesPage key="tenant" />} />
              <Route path="/my-maintenance" element={<MaintenancePage key="tenant-maintenance" />} />
            </Route>
            <Route element={<PermissionRoute permission="work-order:read" />}>
              <Route path="/work-orders" element={<WorkOrdersPage />} />
            </Route>
            <Route element={<PermissionRoute permission="work-assignment:admin" role="ADMIN" />}>
              <Route path="/operations-assignments" element={<OperationsAssignmentsPage />} />
            </Route>

            <Route element={<PermissionRoute permission="vendor:admin" role="ADMIN" />}>
              <Route path="/vendors" element={<VendorRegistryPage />} />
            </Route>

            <Route element={<PermissionRoute permission="inspection:read" />}>
              <Route path="/inspections" element={<OperationalRecordPage workflow="inspection" />} />
            </Route>

            <Route element={<PermissionRoute permission="operations:dashboard" />}>
              <Route path="/operational-dashboard" element={<OperationalDashboardPage />} />
              <Route path="/maintenance-calendar" element={<MaintenanceCalendarPage />} />
            </Route>

            {/* Vacancies & Viewings - requires vacancy:read */}
            <Route element={<PermissionRoute permission="vacancy:read" />}>
              <Route path="/vacancies" element={<ComingSoonPage
                title="Vacancies & Viewings"
                description="Vacancy management and viewing scheduling. Advertise vacancies, schedule viewings, and track applications."
                icon={<Eye className="w-8 h-8" />}
                permission="vacancy:read"
              />} />
            </Route>

            <Route element={<PermissionRoute permission="system:admin" role="ADMIN" />}>
              <Route path="/listings" element={<AdminListings />} />
            </Route>
            {/* Audit Logs - requires audit:read */}
            <Route element={<PermissionRoute permission="audit:read" />}>
              <Route path="/audit-logs" element={<AuditLogsPage />} />
            </Route>
          </Route>

          <Route path="/forbidden" element={<ForbiddenPage />} />
          <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </Layout>
    </AuthProvider>
  );
}
