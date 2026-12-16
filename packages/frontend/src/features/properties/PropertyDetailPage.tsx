import { PortfolioPanel } from '@/features/portfolio/PortfolioPanel';
import { LeaseDirectory } from '@/features/leases/LeasesPage';
import { useState, useEffect, useCallback } from 'react';
import { useParams, Link, useLocation, useNavigate } from 'react-router-dom';
import { showWaterReviewLinks } from '@/features/water-meters/WaterMetersPage';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Alert } from '@/components/ui/Alert';
import { ConfirmModal } from '@/components/ui/Modal';
import { ArrowLeft, Home, Building, MapPin, Edit, Trash2, Loader2, Share2, Users, Building2, Home as HomeIcon, Plus } from 'lucide-react';
import { AddOwnershipShare } from './AddOwnershipShare';
import { PropertyPhotoGallery } from './PropertyPhotoGallery';
import { format } from 'date-fns';
import { getProperty, updatePropertyStatus, listOwnershipShares, endOwnershipShare, type Property, type OwnershipShare } from './api';

export function PropertyDetailPage(): JSX.Element {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { state } = useLocation() as { state: { photoFailures?: string[] } | null };
  const { hasPermission, hasRole } = useAuth();
  const [property, setProperty] = useState<Property | null>(null);
  const [ownershipShares, setOwnershipShares] = useState<OwnershipShare[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [endingOwnership, setEndingOwnership] = useState(false);
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [showEndOwnershipModal, setShowEndOwnershipModal] = useState(false);
  const [newStatus, setNewStatus] = useState<'ACTIVE' | 'INACTIVE' | 'UNDER_MAINTENANCE' | 'PENDING_VERIFICATION' | 'ARCHIVED'>('ACTIVE');
  const [endingOwnershipId, setEndingOwnershipId] = useState<string | null>(null);
  const [endDate, setEndDate] = useState<string>('');

  const canRead = hasPermission('property:read');
  const canUpdate = hasPermission('property:update');
  const canManage = hasPermission('property:manage');
  const canOwnershipRead = hasPermission('ownership:read');
  const canAddOwnership = hasRole('ADMIN') && hasPermission('ownership:create');
  const canOwnershipDelete = hasPermission('ownership:delete');
  const canBuildingRead = hasPermission('building:read');
  const canBuildingCreate = hasPermission('building:create');
  const canUnitRead = hasPermission('unit:read');
  const canUnitCreate = hasPermission('unit:create');

  const [activeTab, setActiveTab] = useState<'details' | 'buildings' | 'units'>('details');

  const fetchProperty = useCallback(async () => {
    if (!id || !canRead) return;
    try {
      setLoading(true);
      const data = await getProperty(id);
      setProperty(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch property');
    } finally {
      setLoading(false);
    }
  }, [id, canRead]);

  const fetchOwnershipShares = useCallback(async () => {
    if (!id || !canOwnershipRead) return;
    try {
      const response = await listOwnershipShares(id);
      setOwnershipShares(response.ownershipShares);
    } catch {
      // Error handling
    }
  }, [id, canOwnershipRead]);

  useEffect(() => {
    fetchProperty();
    fetchOwnershipShares();
  }, [fetchProperty, fetchOwnershipShares]);

  const handleStatusChange = async () => {
    if (!property) return;
    try {
      setUpdatingStatus(true);
      const updated = await updatePropertyStatus(property.id, { status: newStatus });
      setProperty(updated);
      setShowStatusModal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleEndOwnership = async () => {
    if (!endingOwnershipId) return;
    try {
      setEndingOwnership(true);
      await endOwnershipShare(property!.id, endingOwnershipId, { endDate });
      setEndingOwnershipId(null);
      setShowEndOwnershipModal(false);
      fetchOwnershipShares();
      fetchProperty();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to end ownership');
    } finally {
      setEndingOwnership(false);
    }
  };

  const handleDelete = async () => {
    setError('Delete functionality not implemented - use archive status instead');
  };

  if (!canRead) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <Home className="mx-auto h-12 w-12 text-gray-300" />
          <h3 className="mt-4 text-lg font-medium text-gray-900">Access Denied</h3>
          <p className="mt-1 text-gray-500">You don't have permission to view this property.</p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
      </div>
    );
  }

  if (error) {
    return (
      <Alert variant="danger" className="max-w-2xl">
        <p>{error}</p>
      </Alert>
    );
  }

  if (!property) {
    return (
      <Alert variant="danger" className="max-w-2xl">
        <p>Property not found</p>
      </Alert>
    );
  }

  const getClassificationIcon = (classification: string) => {
    switch (classification) {
      case 'RESIDENTIAL': return <Home className="h-4 w-4" />;
      case 'COMMERCIAL': return <Building className="h-4 w-4" />;
      case 'MIXED_USE': return <Building className="h-4 w-4" />;
      case 'LAND': return <MapPin className="h-4 w-4" />;
      case 'INDUSTRIAL': return <Building className="h-4 w-4" />;
      default: return <Home className="h-4 w-4" />;
    }
  };

  const getStatusBadgeVariant = (status: string) => {
    switch (status) {
      case 'ACTIVE': return 'success';
      case 'INACTIVE': return 'secondary';
      case 'UNDER_MAINTENANCE': return 'warning';
      case 'PENDING_VERIFICATION': return 'warning';
      case 'ARCHIVED': return 'secondary';
      default: return 'secondary';
    }
  };

  const getTypeLabel = (type: string) => {
    const labels: Record<string, string> = {
      APARTMENT: 'Apartment',
      HOUSE: 'House',
      VILLA: 'Villa',
      TOWNHOUSE: 'Townhouse',
      CONDOMINIUM: 'Condominium',
      OFFICE: 'Office',
      RETAIL: 'Retail',
      WAREHOUSE: 'Warehouse',
      LAND_PARCEL: 'Land Parcel',
      OTHER: 'Other',
    };
    return labels[type] || type;
  };

  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(new Date());
  const activeShares = ownershipShares.filter(s => s.startDate.slice(0, 10) <= today && (!s.endDate || s.endDate.slice(0, 10) >= today));
  const totalActivePercentage = activeShares.reduce((sum, s) => sum + parseFloat(s.percentage), 0);

  return (
    <div className="space-y-6">
      {!!state?.photoFailures?.length && (
        <Alert variant="warning">
          <p>Property created. Retry these photos in the gallery below.</p>
          <ul className="list-disc pl-5">
            {state.photoFailures.map((failure, index) => <li key={index}>{failure}</li>)}
          </ul>
        </Alert>
      )}
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => window.history.back()}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back
        </Button>
        <div className="flex-1">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-2xl font-bold text-gray-900">{property.name}</h1>
            <Badge variant="outline">
              {getClassificationIcon(property.classification)}
              {property.classification}
            </Badge>
            <Badge variant="outline">{getTypeLabel(property.type)}</Badge>
            <Badge variant={getStatusBadgeVariant(property.status)}>
              {property.status.replace('_', ' ')}
            </Badge>
          </div>
          <p className="text-gray-500 mt-1">Reference: <span className="font-mono text-sm">{property.reference}</span></p>
        </div>
      </div>

      {hasRole('LANDLORD') && showWaterReviewLinks && (
        <Link className="font-semibold underline" to={'/water-meters/' + encodeURIComponent(property.id)}>
          Water meters and bill estimates
        </Link>
      )}

      <div className="border-b border-gray-200">
        <nav className="flex gap-1" aria-label="Property tabs">
          <Button
            variant={activeTab === 'details' ? 'primary' : 'ghost'}
            className="rounded-none border-0 border-b-2 border-transparent"
            onClick={() => setActiveTab('details')}
          >
            <HomeIcon className="mr-2 h-4 w-4" />
            Details
          </Button>
          {(canBuildingRead || canBuildingCreate) && (
            <Button
              variant={activeTab === 'buildings' ? 'primary' : 'ghost'}
              className="rounded-none border-0 border-b-2 border-transparent"
              onClick={() => setActiveTab('buildings')}
            >
              <Building2 className="mr-2 h-4 w-4" />
              Buildings
              {canBuildingCreate && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-2 p-1"
                  onClick={(e) => {
                    e.stopPropagation();
                    navigate(`/properties/${property.id}/buildings/create`);
                  }}
                  icon={<Plus className="w-3 h-3" />}
                >
                  Add
                </Button>
              )}
            </Button>
          )}
          {(canUnitRead || canUnitCreate) && (
            <Button
              variant={activeTab === 'units' ? 'primary' : 'ghost'}
              className="rounded-none border-0 border-b-2 border-transparent"
              onClick={() => setActiveTab('units')}
            >
              <HomeIcon className="mr-2 h-4 w-4" />
              Units
              {canUnitCreate && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-2 p-1"
                  onClick={(e) => {
                    e.stopPropagation();
                    navigate(`/properties/${property.id}/units/create`);
                  }}
                  icon={<Plus className="w-3 h-3" />}
                >
                  Add
                </Button>
              )}
            </Button>
          )}
        </nav>
      </div>

      {activeTab === 'details' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 space-y-6">
            <Card className="p-6">
              <h2 className="text-lg font-semibold text-gray-900 mb-4">Location</h2>
              <dl className="grid gap-4 sm:grid-cols-2">
                <div>
                  <dt className="text-sm text-gray-500">Physical Address</dt>
                  <dd className="mt-1 font-medium text-gray-900 space-y-1">
                    {property.addressLine1 && <p>{property.addressLine1}</p>}
                    {property.addressLine2 && <p>{property.addressLine2}</p>}
                    {property.city && <p>{property.city}</p>}
                    {property.county && <p>{property.county}</p>}
                    {property.subCounty && <p>{property.subCounty}</p>}
                    {property.postalCode && <p>{property.postalCode}</p>}
                    {property.country && <p>{property.country}</p>}
                  </dd>
                </div>
                {property.postalAddressLine1 && (
                  <div>
                    <dt className="text-sm text-gray-500">Postal Address</dt>
                    <dd className="mt-1 font-medium text-gray-900 space-y-1">
                      <p>{property.postalAddressLine1}</p>
                      {property.postalAddressLine2 && <p>{property.postalAddressLine2}</p>}
                      {property.postalCity && <p>{property.postalCity}</p>}
                      {property.postalCounty && <p>{property.postalCounty}</p>}
                      {property.postalPostalCode && <p>{property.postalPostalCode}</p>}
                      {property.postalCountry && <p>{property.postalCountry}</p>}
                    </dd>
                  </div>
                )}
                {property.latitude && property.longitude && (
                  <div className="sm:col-span-2">
                    <dt className="text-sm text-gray-500">GPS Coordinates</dt>
                    <dd className="mt-1 font-medium text-gray-900 flex items-center gap-2">
                      <MapPin className="h-4 w-4 text-gray-400" />
                      {property.latitude}, {property.longitude}
                      {(parseFloat(property.latitude) < -4.7 || parseFloat(property.latitude) > 4.7 ||
                        parseFloat(property.longitude) < 33.9 || parseFloat(property.longitude) > 41.9) && (
                        <span className="text-amber-600 text-sm">⚠ Outside Kenya bounds</span>
                      )}
                    </dd>
                  </div>
                )}
              </dl>
            </Card>

            {property.description && (
              <Card className="p-6">
                <h2 className="text-lg font-semibold text-gray-900 mb-4">Description</h2>
                <p className="text-gray-500 whitespace-pre-wrap">{property.description}</p>
              </Card>
            )}

            {property.notes && (
              <Card className="p-6">
                <h2 className="text-lg font-semibold text-gray-900 mb-4">Notes</h2>
                <p className="text-gray-500 whitespace-pre-wrap">{property.notes}</p>
              </Card>
            )}

            <Card className="p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
                <Users className="h-5 w-5 text-gray-400" />
                Ownership ({totalActivePercentage.toFixed(2)}% allocated)
              </h2>
                {canAddOwnership && (
                  <AddOwnershipShare key={property.id} propertyId={property.id} onSaved={() => {
                    void fetchOwnershipShares();
                  }} />
                )}
              </div>
              {canOwnershipRead && ownershipShares.length > 0 ? (
                <div className="space-y-3">
                  {ownershipShares.map((share) => (
                    <div key={share.id} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                      <div className="flex items-center gap-3">
                        <Badge variant={share.landlord?.type === 'CORPORATE' ? 'default' : 'secondary'}>
                          {share.landlord?.type}
                        </Badge>
                        <div>
                          <p className="font-medium">{share.landlord?.name}</p>
                          <p className="text-sm text-gray-500">{share.landlord?.email || share.landlord?.phone || 'No contact'}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-medium">{share.percentage}%</span>
                        <span className="text-sm text-gray-500">
                          {format(new Date(share.startDate), 'PP')} - {share.endDate ? format(new Date(share.endDate), 'PP') : 'Present'}
                        </span>
                        {canOwnershipDelete && !share.endDate && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEndingOwnershipId(share.id);
                              setEndDate(new Date().toISOString().split('T')[0] as string);
                              setShowEndOwnershipModal(true);
                            }}
                          >
                            End
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : canOwnershipRead ? (
                <p className="text-gray-500 text-center py-8">No ownership shares assigned</p>
              ) : (
                <p className="text-gray-500 text-center py-8">No permission to view ownership</p>
              )}
            </Card>

            {hasRole('ADMIN') && (
              <PropertyPhotoGallery key={property.id} property={property} canUpload={canUpdate} />
            )}
          </div>

          <div className="space-y-4">
            <Card className="p-6">
              <div className="flex items-center gap-2 mb-4">
                <Share2 className="h-5 w-5 text-gray-400" />
                <h2 className="font-semibold text-gray-900">Actions</h2>
              </div>
              <div className="space-y-2">
                {canUpdate && (
                  <Link to={`/properties/${property.id}/edit`}>
                    <Button className="w-full justify-start">
                      <Edit className="mr-2 h-4 w-4" />
                      Edit Property
                    </Button>
                  </Link>
                )}
                {canManage && property.status !== 'INACTIVE' && (
                  <Button
                    variant="outline"
                    className="w-full justify-start"
                    onClick={() => {
                      setNewStatus('INACTIVE');
                      setShowStatusModal(true);
                    }}
                  >
                    Deactivate
                  </Button>
                )}
                {canManage && property.status !== 'ACTIVE' && (
                  <Button
                    variant="outline"
                    className="w-full justify-start"
                    onClick={() => {
                      setNewStatus('ACTIVE');
                      setShowStatusModal(true);
                    }}
                  >
                    Activate
                  </Button>
                )}
                {canManage && property.status !== 'ARCHIVED' && (
                  <Button
                    variant="outline"
                    className="w-full justify-start"
                    onClick={() => {
                      setNewStatus('ARCHIVED');
                      setShowStatusModal(true);
                    }}
                  >
                    Archive
                  </Button>
                )}
                {canManage && (
                  <Button
                    variant="danger"
                    className="w-full justify-start"
                    onClick={handleDelete}
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    Delete
                  </Button>
                )}
              </div>
            </Card>

            <Card className="p-6">
              <h2 className="font-semibold text-gray-900 mb-4">Metadata</h2>
              <dl className="space-y-3 text-sm">
                <div>
                  <dt className="text-gray-500">Created</dt>
                  <dd className="mt-1 font-medium text-gray-900">{format(new Date(property.createdAt), 'PPp')}</dd>
                </div>
                <div>
                  <dt className="text-gray-500">Last Updated</dt>
                  <dd className="mt-1 font-medium text-gray-900">{format(new Date(property.updatedAt), 'PPp')}</dd>
                </div>
                {property.createdBy && (
                  <div>
                    <dt className="text-gray-500">Created By</dt>
                    <dd className="mt-1 font-medium text-gray-900">{property.createdBy}</dd>
                  </div>
                )}
                {property.updatedBy && (
                  <div>
                    <dt className="text-gray-500">Updated By</dt>
                    <dd className="mt-1 font-medium text-gray-900">{property.updatedBy}</dd>
                  </div>
                )}
              </dl>
            </Card>
          </div>
        </div>
      )}

      {activeTab === 'buildings' && canBuildingRead && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold text-gray-900 flex items-center gap-2">
              <Building2 className="h-6 w-6" />
              Buildings
            </h2>
            {canBuildingCreate && (
              <Button onClick={() => navigate(`/properties/${property.id}/buildings/create`)} icon={<Plus className="w-4 h-4" />}>
                Add Building
              </Button>
            )}
          </div>
          <Card className="p-6">
            <p className="text-gray-500 text-center py-8">
              Building list view will be shown here. Navigate to <code>/properties/{property.id}/buildings</code> for full building management.
            </p>
          </Card>
        </div>
      )}

      {activeTab === 'units' && canUnitRead && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold text-gray-900 flex items-center gap-2">
              <HomeIcon className="h-6 w-6" />
              Units
            </h2>
            {canUnitCreate && (
              <Button onClick={() => navigate(`/properties/${property.id}/units/create`)} icon={<Plus className="w-4 h-4" />}>
                Add Unit
              </Button>
            )}
          </div>
          <Card className="p-6">
            <p className="text-gray-500 text-center py-8">
              Unit list view will be shown here. Navigate to <code>/properties/{property.id}/units</code> for full unit management.
            </p>
          </Card>
        </div>
      )}

      <ConfirmModal
        isOpen={showStatusModal}
        onClose={() => setShowStatusModal(false)}
        onConfirm={handleStatusChange}
        title={`Change Status to ${newStatus}`}
        message={`Are you sure you want to change the status of "${property.name}" to ${newStatus}?`}
        confirmText={newStatus}
        cancelText="Cancel"
        variant="primary"
        loading={updatingStatus}
      />

      <ConfirmModal
        isOpen={showEndOwnershipModal}
        onClose={() => { setShowEndOwnershipModal(false); setEndingOwnershipId(null); }}
        onConfirm={handleEndOwnership}
        title="End Ownership"
        message="Are you sure you want to end this ownership share? This will set the end date and preserve the historical record."
        confirmText="End Ownership"
        cancelText="Cancel"
        variant="danger"
        loading={endingOwnership}
      />
      <LeaseDirectory embedded resource={`/properties/${property.id}/leases`} />
      <PortfolioPanel kind="properties" propertyId={property.id} heading="Property portfolio summary" />
    </div>
  );
}
