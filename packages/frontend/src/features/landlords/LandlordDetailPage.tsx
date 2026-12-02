import { LandlordSignIn } from './LandlordSignIn';
import { PortfolioPanel } from '@/features/portfolio/PortfolioPanel';
import { useState, useEffect, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Alert } from '@/components/ui/Alert';
import { ConfirmModal } from '@/components/ui/Modal';
import { ArrowLeft, Building2, User, Mail, Phone, Edit, Trash2, Loader2, Building } from 'lucide-react';
import { format } from 'date-fns';
import { getLandlord, updateLandlordStatus, type Landlord } from './api';

export function LandlordDetailPage(): JSX.Element {
  const { id } = useParams<{ id: string }>();
  const { hasPermission, hasRole } = useAuth();
  const [landlord, setLandlord] = useState<Landlord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [newStatus, setNewStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');

  const canRead = hasPermission('landlord:read');
  const canUpdate = hasPermission('landlord:update');
  const canManage = hasPermission('landlord:manage');

  const fetchLandlord = useCallback(async () => {
    if (!id || !canRead) return;
    try {
      setLoading(true);
      const data = await getLandlord(id);
      setLandlord(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch landlord');
    } finally {
      setLoading(false);
    }
  }, [id, canRead]);

  useEffect(() => {
    fetchLandlord();
  }, [fetchLandlord]);

  const handleStatusChange = async () => {
    if (!landlord) return;
    try {
      setUpdatingStatus(true);
      const updated = await updateLandlordStatus(landlord.id, { status: newStatus });
      setLandlord(updated);
      setShowStatusModal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleDelete = async () => {
    // Delete not implemented in backend yet
    setError('Delete functionality not yet implemented');
  };

  if (!canRead) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <Building2 className="mx-auto h-12 w-12 text-gray-300" />
          <h3 className="mt-4 text-lg font-medium text-gray-900">Access Denied</h3>
          <p className="mt-1 text-gray-500">You don't have permission to view this landlord.</p>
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

  if (!landlord) {
    return (
      <Alert variant="danger" className="max-w-2xl">
        <p>Landlord not found</p>
      </Alert>
    );
  }

  const isCorporate = landlord.type === 'CORPORATE';

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => window.history.back()}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back
        </Button>
        <div className="flex-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold text-gray-900">{landlord.name}</h1>
            <Badge variant={isCorporate ? 'default' : 'secondary'}>
              {isCorporate ? <Building2 className="mr-1 h-3 w-3" /> : <User className="mr-1 h-3 w-3" />}
              {isCorporate ? 'Corporate' : 'Individual'}
            </Badge>
            <Badge variant={landlord.status === 'ACTIVE' ? 'success' : 'secondary'}>
              {landlord.status}
            </Badge>
          </div>
          <p className="text-gray-500 mt-1">
            {hasPermission('finance:landlord_grant_review') && (
              <Link className="ml-3 underline" to={'/landlords/' + landlord.id + '/financial-grants'}>
                Financial grants
              </Link>
            )}
            {landlord.userId ? 'Linked to user account' : 'No linked user account'}
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <Card className="p-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">Contact Information</h2>
            <dl className="grid gap-4 sm:grid-cols-2">
              <div>
                <dt className="text-sm text-gray-500">Email</dt>
                <dd className="mt-1 font-medium text-gray-900 flex items-center gap-2">
                  <Mail className="h-4 w-4 text-gray-400" />
                  {landlord.email || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-gray-500">Phone</dt>
                <dd className="mt-1 font-medium text-gray-900 flex items-center gap-2">
                  <Phone className="h-4 w-4 text-gray-400" />
                  {landlord.phone || '—'}
                </dd>
              </div>
            </dl>
          </Card>

          <Card className="p-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">
              {isCorporate ? 'Corporate Details' : 'Personal Details'}
            </h2>
            <dl className="grid gap-4 sm:grid-cols-2">
              {isCorporate ? (
                <>
                  <div>
                    <dt className="text-sm text-gray-500">Registration Number</dt>
                    <dd className="mt-1 font-medium text-gray-900">{landlord.registrationNo || '—'}</dd>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <dt className="text-sm text-gray-500">Identification</dt>
                    <dd className="mt-1 font-medium text-gray-900">{landlord.identification || '—'}</dd>
                  </div>
                </>
              )}
            </dl>
          </Card>

          {landlord.addressLine1 && (
            <Card className="p-6">
              <h2 className="text-lg font-semibold text-gray-900 mb-4">Address</h2>
              <address className="not-italic text-gray-900 space-y-1">
                <p>{landlord.addressLine1}</p>
                {landlord.addressLine2 && <p>{landlord.addressLine2}</p>}
                {landlord.city && <p>{landlord.city}</p>}
                {landlord.state && <p>{landlord.state}</p>}
                {landlord.postalCode && <p>{landlord.postalCode}</p>}
                {landlord.country && <p>{landlord.country}</p>}
              </address>
            </Card>
          )}

          {landlord.notes && (
            <Card className="p-6">
              <h2 className="text-lg font-semibold text-gray-900 mb-4">Notes</h2>
              <p className="text-gray-500 whitespace-pre-wrap">{landlord.notes}</p>
            </Card>
          )}

          <Card className="p-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">Portfolio</h2>
            <p className="text-gray-500 text-center py-8">
              Properties will appear here after Slice 2 (Property Management) is implemented.
            </p>
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="p-6">
            <div className="flex items-center gap-2 mb-4">
              <Building className="h-5 w-5 text-gray-400" />
              <h2 className="font-semibold text-gray-900">Actions</h2>
            </div>
            <div className="space-y-2">
              {canUpdate && (
                <Link to={`/landlords/${landlord.id}/edit`}>
                  <Button className="w-full justify-start">
                    <Edit className="mr-2 h-4 w-4" />
                    Edit Landlord
                  </Button>
                </Link>
              )}
              {canManage && landlord.status !== 'INACTIVE' && (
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
              {canManage && landlord.status !== 'ACTIVE' && (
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
                <dd className="mt-1 font-medium text-gray-900">{format(new Date(landlord.createdAt), 'PPp')}</dd>
              </div>
              <div>
                <dt className="text-gray-500">Last Updated</dt>
                <dd className="mt-1 font-medium text-gray-900">{format(new Date(landlord.updatedAt), 'PPp')}</dd>
              </div>
              {landlord.createdBy && (
                <div>
                  <dt className="text-gray-500">Created By</dt>
                  <dd className="mt-1 font-medium text-gray-900">{landlord.createdBy}</dd>
                </div>
              )}
              {landlord.updatedBy && (
                <div>
                  <dt className="text-gray-500">Updated By</dt>
                  <dd className="mt-1 font-medium text-gray-900">{landlord.updatedBy}</dd>
                </div>
              )}
            </dl>
          </Card>
        </div>
      </div>

      <ConfirmModal
        isOpen={showStatusModal}
        onClose={() => setShowStatusModal(false)}
        onConfirm={handleStatusChange}
        title={newStatus === 'ACTIVE' ? 'Activate Landlord' : 'Deactivate Landlord'}
        message={newStatus === 'ACTIVE'
          ? `Are you sure you want to activate "${landlord.name}"?`
          : `Are you sure you want to deactivate "${landlord.name}"? This may affect their access to the portal.`}
        confirmText={newStatus === 'ACTIVE' ? 'Activate' : 'Deactivate'}
        cancelText="Cancel"
        variant={newStatus === 'ACTIVE' ? 'primary' : 'danger'}
        loading={updatingStatus}
      />
      {hasRole('ADMIN') && <LandlordSignIn id={landlord.id} linked={Boolean(landlord.userId)} onChange={fetchLandlord} />}
      <PortfolioPanel kind="ownership-projections" landlordId={landlord.id} heading="Owned properties and gross projections" />
    </div>
  );
}
