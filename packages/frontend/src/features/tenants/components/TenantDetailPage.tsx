import { LeaseDirectory } from '@/features/leases/LeasesPage';
import { ScopedArrearsSummary } from '@/features/finance/ArrearsPage';
import { useState, useEffect, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Edit,
  Trash2,
  FileText,
  User,
  Phone,
  Mail,
  Shield,
  Link,
  Unlink,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { listUsers } from '@/features/users/api';
import type { User as PortalUser } from '@/features/users/types';
import { Card } from '@/components/ui/Card';
import { tenantsApi } from '@/features/tenants/api';
import type {
  Tenant,
  TenantStatus,
  TenantDocumentType,
} from '@/features/tenants/types';
import {
  TENANT_STATUS_OPTIONS,
  TENANT_DOCUMENT_TYPE_OPTIONS,
} from '@/features/tenants/types';
import { confirmDialog } from '@/lib/dialog';

export function TenantDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [accountSearch, setAccountSearch] = useState('');
  const [users, setUsers] = useState<PortalUser[]>([]);
  const [selectedUser, setSelectedUser] = useState('');
  const [linking, setLinking] = useState(false);
  const [events, setEvents] = useState<
    Awaited<ReturnType<typeof tenantsApi.history>>
  >([]);
  const [savingDocument, setSavingDocument] = useState(false);
  const [status, setStatus] = useState<TenantStatus>('ACTIVE');

  const fetchTenant = async () => {
    if (!id) return;
    try {
      setLoading(true);
      const data = await tenantsApi.get(id);
      setTenant(data);
      setStatus(data.status);
      setEvents(await tenantsApi.history(id));
      setError(null);
    } catch (err) {
      setError('Failed to load tenant');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTenant();
  }, [id]);

  const handleEdit = () => {
    if (id) {
      navigate(`/tenants/${id}/edit`);
    }
  };

  const handleDelete = async () => {
    if (!id) return;
    const confirmed = await confirmDialog({
      title: 'Archive tenant',
      message:
        'Archive this tenant? Archived records are retained and cannot be reactivated.',
      confirmText: 'Archive',
      variant: 'danger',
    });
    if (!confirmed) return;

    try {
      setDeleting(true);
      if (tenant)
        setTenant({
          ...tenant,
          status: (await tenantsApi.updateStatus(id, { status: 'ARCHIVED' }))
            .status,
        });
    } catch (err) {
      console.error(err);
    } finally {
      setDeleting(false);
    }
  };

  const handleBack = () => {
    navigate('/tenants');
  };

  if (!tenant) {
    if (loading) return <div className="p-8 text-center">Loading...</div>;
    return (
      <div className="p-8 text-center text-red-500">
        {error || 'Tenant not found'}
      </div>
    );
  }

  const getStatusBadge = (status: TenantStatus) => {
    const option = TENANT_STATUS_OPTIONS.find(
      (opt: { value: TenantStatus; label: string }) => opt.value === status
    );
    let variant: 'success' | 'warning' | 'default' | 'danger' = 'default';
    if (status === 'ACTIVE') variant = 'success';
    else if (status === 'INACTIVE') variant = 'default';
    else if (status === 'BLACKLISTED') variant = 'danger';
    else if (status === 'ARCHIVED') variant = 'default';
    return <Badge variant={variant}>{option?.label || status}</Badge>;
  };

  const getDocumentTypeLabel = (type: TenantDocumentType) => {
    const option = TENANT_DOCUMENT_TYPE_OPTIONS.find(
      (opt: { value: TenantDocumentType; label: string }) => opt.value === type
    );
    return option?.label || type;
  };

  const handleLinkAccount = async () => {
    if (!id || !selectedUser) return;
    if (
      !(await confirmDialog({
        title: 'Link account',
        message: 'Link the selected active user to this tenant?',
        confirmText: 'Link',
      }))
    )
      return;
    try {
      await tenantsApi.linkAccount(id, { userId: selectedUser });
      setLinking(false);
      await fetchTenant();
    } catch {
      setError('Could not link this user account.');
    }
  };

  const handleUnlinkAccount = async () => {
    if (!id || !tenant.userId) return;
    const confirmed = await confirmDialog({
      title: 'Unlink Account',
      message:
        'Are you sure you want to unlink the user account from this tenant?',
      confirmText: 'Unlink',
      variant: 'danger',
    });
    if (!confirmed) return;

    try {
      await tenantsApi.unlinkAccount(id);
      await fetchTenant();
    } catch (err) {
      console.error(err);
      alert('Failed to unlink account');
    }
  };

  async function changeStatus() {
    if (!id || !tenant || status === tenant.status) return;
    if (
      !(await confirmDialog({
        title: 'Change tenant status',
        message: `Change status to ${status}?`,
        confirmText: 'Change status',
      }))
    )
      return;
    try {
      await tenantsApi.updateStatus(id, { status });
      await fetchTenant();
    } catch {
      setError('Could not change tenant status.');
    }
  }

  async function registerDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!id) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setSavingDocument(true);
    try {
      await tenantsApi.createDocument(id, {
        documentType: String(fields.get('documentType')) as TenantDocumentType,
        fileName: String(fields.get('fileName')),
        storageKey: String(fields.get('storageKey')),
        contentType: String(fields.get('contentType')),
        sizeBytes: Number(fields.get('sizeBytes')),
      });
      form.reset();
      await fetchTenant();
    } catch {
      setError('Could not register document metadata.');
    } finally {
      setSavingDocument(false);
    }
  }

  async function removeDocument(documentId: string) {
    if (
      !id ||
      !(await confirmDialog({
        title: 'Remove metadata',
        message: 'Remove this document metadata entry?',
        confirmText: 'Remove',
      }))
    )
      return;
    try {
      await tenantsApi.deleteDocument(id, documentId);
      await fetchTenant();
    } catch {
      setError('Could not remove document metadata.');
    }
  }

  return (
    <div className="space-y-6">
      {error && <p role="alert">{error}</p>}
      <div className="flex items-center gap-4">
        <Button
          variant="ghost"
          size="sm"
          onClick={handleBack}
          icon={<ArrowLeft className="w-4 h-4" />}
        >
          Back
        </Button>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            {tenant.firstName}{' '}
            {tenant.middleName ? `${tenant.middleName} ` : ''}
            {tenant.lastName}
          </h1>
          <p className="text-gray-500">{tenant.reference}</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {getStatusBadge(tenant.status)}
          <Button
            variant="outline"
            onClick={handleEdit}
            icon={<Edit className="w-4 h-4" />}
          >
            Edit
          </Button>
          <Button
            variant="ghost"
            onClick={handleDelete}
            icon={<Trash2 className="w-4 h-4" />}
            disabled={deleting || tenant.status === 'ARCHIVED'}
          >
            Archive
          </Button>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        <Card className="p-6">
          <div className="flex items-center gap-3">
            <User className="w-6 h-6 text-gray-400" />
            <div>
              <p className="text-sm text-gray-500">Phone</p>
              <p className="font-semibold">{tenant.phoneNumber}</p>
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <div className="flex items-center gap-3">
            <Mail className="w-6 h-6 text-gray-400" />
            <div>
              <p className="text-sm text-gray-500">Email</p>
              <p className="font-semibold">{tenant.email || 'Not provided'}</p>
            </div>
          </div>
        </Card>

        <Card className="p-6">
          <div className="flex items-center gap-3">
            <Shield className="w-6 h-6 text-gray-400" />
            <div>
              <p className="text-sm text-gray-500">ID Type</p>
              <p className="font-semibold">
                {tenant.identificationType || 'Not provided'}
              </p>
            </div>
          </div>
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card className="p-6">
          <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <User className="w-5 w-5 text-gray-400" />
            Personal Information
          </h3>
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-gray-500">Full Name</dt>
              <dd className="mt-1 font-medium text-gray-900">
                {tenant.firstName}{' '}
                {tenant.middleName ? `${tenant.middleName} ` : ''}
                {tenant.lastName}
              </dd>
            </div>
            {tenant.dateOfBirth && (
              <div>
                <dt className="text-gray-500">Date of Birth</dt>
                <dd className="mt-1 font-medium text-gray-900">
                  {new Date(tenant.dateOfBirth).toLocaleDateString()}
                </dd>
              </div>
            )}
            {tenant.identificationNumber && (
              <div>
                <dt className="text-gray-500">ID Number</dt>
                <dd className="mt-1 font-medium text-gray-900 font-mono">
                  {tenant.identificationNumber}
                </dd>
              </div>
            )}
            {tenant.occupation && (
              <div>
                <dt className="text-gray-500">Occupation</dt>
                <dd className="mt-1 font-medium text-gray-900">
                  {tenant.occupation}
                </dd>
              </div>
            )}
            {tenant.employer && (
              <div>
                <dt className="text-gray-500">Employer</dt>
                <dd className="mt-1 font-medium text-gray-900">
                  {tenant.employer}
                </dd>
              </div>
            )}
          </dl>
        </Card>

        <Card className="p-6">
          <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <Phone className="w-5 w-5 text-gray-400" />
            Contact Information
          </h3>
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-gray-500">Primary Phone</dt>
              <dd className="mt-1 font-medium text-gray-900">
                {tenant.phoneNumber}
              </dd>
            </div>
            {tenant.alternativePhone && (
              <div>
                <dt className="text-gray-500">Alternative Phone</dt>
                <dd className="mt-1 font-medium text-gray-900">
                  {tenant.alternativePhone}
                </dd>
              </div>
            )}
            {tenant.email && (
              <div>
                <dt className="text-gray-500">Email</dt>
                <dd className="mt-1 font-medium text-gray-900">
                  {tenant.email}
                </dd>
              </div>
            )}
            {tenant.postalAddress && (
              <div>
                <dt className="text-gray-500">Postal Address</dt>
                <dd className="mt-1 font-medium text-gray-900">
                  {tenant.postalAddress}
                </dd>
              </div>
            )}
            {tenant.physicalAddress && (
              <div>
                <dt className="text-gray-500">Physical Address</dt>
                <dd className="mt-1 font-medium text-gray-900">
                  {tenant.physicalAddress}
                </dd>
              </div>
            )}
          </dl>
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card className="p-6">
          <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <User className="w-5 w-5 text-gray-400" />
            Emergency Contact
          </h3>
          <dl className="space-y-3 text-sm">
            {tenant.emergencyContactName && (
              <div>
                <dt className="text-gray-500">Name</dt>
                <dd className="mt-1 font-medium text-gray-900">
                  {tenant.emergencyContactName}
                </dd>
              </div>
            )}
            {tenant.emergencyContactPhone && (
              <div>
                <dt className="text-gray-500">Phone</dt>
                <dd className="mt-1 font-medium text-gray-900">
                  {tenant.emergencyContactPhone}
                </dd>
              </div>
            )}
            {tenant.emergencyContactRelationship && (
              <div>
                <dt className="text-gray-500">Relationship</dt>
                <dd className="mt-1 font-medium text-gray-900">
                  {tenant.emergencyContactRelationship}
                </dd>
              </div>
            )}
            {!tenant.emergencyContactName && (
              <p className="text-gray-500">No emergency contact provided</p>
            )}
          </dl>
        </Card>

        <Card className="p-6">
          <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <User className="w-5 w-5 text-gray-400" />
            Next of Kin
          </h3>
          <dl className="space-y-3 text-sm">
            {tenant.nextOfKinName && (
              <div>
                <dt className="text-gray-500">Name</dt>
                <dd className="mt-1 font-medium text-gray-900">
                  {tenant.nextOfKinName}
                </dd>
              </div>
            )}
            {tenant.nextOfKinPhone && (
              <div>
                <dt className="text-gray-500">Phone</dt>
                <dd className="mt-1 font-medium text-gray-900">
                  {tenant.nextOfKinPhone}
                </dd>
              </div>
            )}
            {tenant.nextOfKinRelationship && (
              <div>
                <dt className="text-gray-500">Relationship</dt>
                <dd className="mt-1 font-medium text-gray-900">
                  {tenant.nextOfKinRelationship}
                </dd>
              </div>
            )}
            {!tenant.nextOfKinName && (
              <p className="text-gray-500">No next of kin provided</p>
            )}
          </dl>
        </Card>
      </div>

      <Card className="space-y-3">
        <h2 className="font-semibold">Tenant status</h2>
        <label className="block">
          Status
          <select
            className="ml-2 rounded border"
            value={status}
            onChange={(event) => setStatus(event.target.value as TenantStatus)}
          >
            {TENANT_STATUS_OPTIONS.filter(
              (option) =>
                option.value !== 'ARCHIVED' || tenant.status === 'ARCHIVED'
            ).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <Button
          disabled={tenant.status === 'ARCHIVED' || status === tenant.status}
          onClick={() => {
            void changeStatus();
          }}
        >
          Change status
        </Button>
      </Card>
      <Card className="space-y-3">
        <h2 className="font-semibold">Register existing document metadata</h2>
        <form
          className="grid gap-3 md:grid-cols-2"
          onSubmit={(event) => {
            void registerDocument(event);
          }}
        >
          <label>
            Document type
            <select name="documentType" className="block w-full rounded border">
              {TENANT_DOCUMENT_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <Input
            label="Original filename"
            name="fileName"
            required
            maxLength={255}
          />
          <Input
            label="Private storage key"
            name="storageKey"
            required
            maxLength={500}
          />
          <Input
            label="Content type"
            name="contentType"
            required
            maxLength={100}
          />
          <Input
            label="Size in bytes"
            name="sizeBytes"
            type="number"
            min="1"
            max="2147483647"
            required
          />
          <Button type="submit" disabled={savingDocument}>
            Register metadata
          </Button>
        </form>
      </Card>
      <Card>
        <h2 className="font-semibold">Tenant history</h2>
        {events.length ? (
          <ul>
            {events.map((event) => (
              <li key={event.id}>
                {event.action} · {new Date(event.createdAt).toLocaleString()}
              </li>
            ))}
          </ul>
        ) : (
          <p>No recorded changes.</p>
        )}
      </Card>
      <p className="text-sm text-gray-600">
        Document uploads are unavailable until private storage is configured.
        Existing metadata appears below.
      </p>
      {linking && (
        <Card className="space-y-3">
          <Input
            label="Find an active user"
            value={accountSearch}
            onChange={(event) => setAccountSearch(event.target.value)}
          />
          <Button
            onClick={() => {
              setSelectedUser('');
              void listUsers({
                status: 'ACTIVE',
                search: accountSearch,
                limit: 20,
              })
                .then((result) => setUsers(result.users))
                .catch(() => setError('Could not load active users.'));
            }}
          >
            Search users
          </Button>
          <label className="block">
            User account
            <select
              className="ml-2 rounded border"
              value={selectedUser}
              onChange={(event) => setSelectedUser(event.target.value)}
            >
              <option value="">Select account</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.email}
                </option>
              ))}
            </select>
          </label>
          <Button
            disabled={!selectedUser}
            onClick={() => {
              void handleLinkAccount();
            }}
          >
            Confirm link
          </Button>
          <Button variant="ghost" onClick={() => setLinking(false)}>
            Cancel
          </Button>
        </Card>
      )}
      {tenant.documents && tenant.documents.length > 0 && (
        <Card className="p-6">
          <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <FileText className="w-5 w-5 text-gray-400" />
            Documents
          </h3>
          <div className="space-y-3">
            {tenant.documents.map((doc) => (
              <div
                key={doc.id}
                className="flex items-center justify-between p-3 bg-gray-50 rounded-lg"
              >
                <div className="flex items-center gap-3">
                  <Badge variant="outline">
                    {getDocumentTypeLabel(doc.documentType)}
                  </Badge>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      void removeDocument(doc.id);
                    }}
                  >
                    Remove metadata
                  </Button>
                  <div>
                    <p className="font-medium">{doc.fileName}</p>
                    <p className="text-sm text-gray-500">
                      {doc.contentType} • {(doc.sizeBytes / 1024).toFixed(1)} KB
                    </p>
                  </div>
                </div>
                <div className="text-sm text-gray-500">
                  Uploaded by {doc.uploadedBy || 'Unknown'} •{' '}
                  {new Date(doc.createdAt).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card className="p-6">
        <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <Link className="w-5 w-5 text-gray-400" />
          Portal Account
        </h3>
        <dl className="space-y-3 text-sm">
          <div className="flex items-center justify-between">
            <div>
              <dt className="text-gray-500">Status</dt>
              <dd className="mt-1 font-medium text-gray-900">
                {tenant.userId ? 'Linked' : 'Not linked'}
              </dd>
            </div>
            {tenant.userId ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleUnlinkAccount}
                icon={<Unlink className="w-4 h-4" />}
              >
                Unlink
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setLinking(true)}
                icon={<Link className="w-4 h-4" />}
              >
                Link Account
              </Button>
            )}
          </div>
          {tenant.user && (
            <div>
              <dt className="text-gray-500">Linked User</dt>
              <dd className="mt-1 font-medium text-gray-900">
                {tenant.user.fullName || tenant.user.email}
              </dd>
            </div>
          )}
        </dl>
      </Card>

      {tenant.notes && (
        <Card className="p-6">
          <h3 className="text-lg font-semibold mb-4">Notes</h3>
          <p className="text-gray-600 whitespace-pre-wrap">{tenant.notes}</p>
        </Card>
      )}

      <Card className="p-6">
        <h3 className="text-lg font-semibold mb-4">Metadata</h3>
        <div className="grid gap-4 md:grid-cols-4 text-sm">
          <div>
            <p className="text-gray-500">Created</p>
            <p>{new Date(tenant.createdAt).toLocaleString()}</p>
          </div>
          <div>
            <p className="text-gray-500">Updated</p>
            <p>{new Date(tenant.updatedAt).toLocaleString()}</p>
          </div>
          <div>
            <p className="text-gray-500">Created By</p>
            <p>{tenant.createdBy || '—'}</p>
          </div>
          <div>
            <p className="text-gray-500">Updated By</p>
            <p>{tenant.updatedBy || '—'}</p>
          </div>
        </div>
      </Card>
      <ScopedArrearsSummary path={`/tenants/${tenant.id}/financial-summary`} tenantId={tenant.id} />
      <LeaseDirectory embedded resource={`/tenants/${tenant.id}/leases`} />
    </div>
  );
}
