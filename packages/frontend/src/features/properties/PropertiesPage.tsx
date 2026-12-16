import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Badge } from '@/components/ui/Badge';
import { RegisterTable, TableHeader, TableBody, TableRow, TableCell, TableHead } from '@/components/ui/Table';
import { Pagination } from '@/components/ui/Pagination';
import { Search, Plus, Eye, Home, Building, Loader2, MapPin } from 'lucide-react';
import { listProperties, type Property, type PropertyListParams, type PropertyListResponse, type PropertyClassification, type PropertyType, type PropertyStatus } from './api';

export function PropertiesPage(): JSX.Element {
  const { hasPermission, hasRole } = useAuth();
  const navigate = useNavigate();
  const [properties, setProperties] = useState<Property[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [classificationFilter, setClassificationFilter] = useState<'RESIDENTIAL' | 'COMMERCIAL' | 'MIXED_USE' | 'LAND' | 'INDUSTRIAL' | ''>('');
  const [typeFilter, setTypeFilter] = useState<'APARTMENT' | 'HOUSE' | 'VILLA' | 'TOWNHOUSE' | 'CONDOMINIUM' | 'OFFICE' | 'RETAIL' | 'WAREHOUSE' | 'LAND_PARCEL' | 'OTHER' | ''>('');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'INACTIVE' | 'UNDER_MAINTENANCE' | 'PENDING_VERIFICATION' | 'ARCHIVED' | ''>('');
  const [countyFilter, setCountyFilter] = useState('');
  const [page, setPage] = useState(1);
  const [limit] = useState(10);
  const [total, setTotal] = useState(0);

  const canRead = hasPermission('property:read');
  const canCreate = hasPermission('property:create');

  const fetchProperties = useCallback(async () => {
    if (!canRead) return;
    try {
      setLoading(true);
      const params: PropertyListParams = { page, limit };
      if (search) params.search = search;
      if (classificationFilter) params.classification = classificationFilter;
      if (typeFilter) params.type = typeFilter;
      if (statusFilter) params.status = statusFilter;
      if (countyFilter) params.county = countyFilter;
      const response: PropertyListResponse = await listProperties(params);
      setProperties(response.properties);
      setTotal(response.total);
    } catch {
      // Error handling could be added here with a toast notification
    } finally {
      setLoading(false);
    }
  }, [canRead, page, limit, search, classificationFilter, typeFilter, statusFilter, countyFilter]);

  useEffect(() => {
    fetchProperties();
  }, [fetchProperties]);

  if (!canRead) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <Home className="mx-auto h-12 w-12 text-gray-300" />
          <h3 className="mt-4 text-lg font-medium text-gray-900">Access Denied</h3>
          <p className="mt-1 text-gray-500">You don't have permission to view properties.</p>
        </div>
      </div>
    );
  }

  const getClassificationIcon = (classification: string) => {
    switch (classification) {
      case 'RESIDENTIAL': return <Home className="h-3 w-3" />;
      case 'COMMERCIAL': return <Building className="h-3 w-3" />;
      case 'MIXED_USE': return <Building className="h-3 w-3" />;
      case 'LAND': return <MapPin className="h-3 w-3" />;
      case 'INDUSTRIAL': return <Building className="h-3 w-3" />;
      default: return <Home className="h-3 w-3" />;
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

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Properties</h1>
          <p className="text-gray-500 dark:text-slate-400">Manage property portfolio and assets</p>
        </div>
        <div className="flex flex-wrap gap-2">
        {hasRole('ADMIN') && <Button onClick={() => navigate('/properties/bulk-import')}>Bulk import</Button>}
        {canCreate && (
          <Button onClick={() => navigate('/properties/create')}>
            <Plus className="mr-2 h-4 w-4" />
            Add Property
          </Button>
        )}
        </div>
      </div>

      <Card>
        <div className="p-4 border-b border-gray-200">
          <div className="flex flex-col sm:flex-row gap-4 mb-4">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <Input
                placeholder="Search properties..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                className="pl-10"
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Select
              value={classificationFilter}
              onChange={(e) => setClassificationFilter(e.target.value as PropertyClassification | '')}
              placeholder="All Classifications"
              options={[
                { value: '', label: 'All Classifications' },
                { value: 'RESIDENTIAL', label: 'Residential' },
                { value: 'COMMERCIAL', label: 'Commercial' },
                { value: 'MIXED_USE', label: 'Mixed Use' },
                { value: 'LAND', label: 'Land' },
                { value: 'INDUSTRIAL', label: 'Industrial' },
              ]}
              className="w-48"
            />
            <Select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as PropertyType | '')}
              placeholder="All Types"
              options={[
                { value: '', label: 'All Types' },
                { value: 'APARTMENT', label: 'Apartment' },
                { value: 'HOUSE', label: 'House' },
                { value: 'VILLA', label: 'Villa' },
                { value: 'TOWNHOUSE', label: 'Townhouse' },
                { value: 'CONDOMINIUM', label: 'Condominium' },
                { value: 'OFFICE', label: 'Office' },
                { value: 'RETAIL', label: 'Retail' },
                { value: 'WAREHOUSE', label: 'Warehouse' },
                { value: 'LAND_PARCEL', label: 'Land Parcel' },
                { value: 'OTHER', label: 'Other' },
              ]}
              className="w-48"
            />
            <Select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as PropertyStatus | '')}
              placeholder="All Status"
              options={[
                { value: '', label: 'All Status' },
                { value: 'ACTIVE', label: 'Active' },
                { value: 'INACTIVE', label: 'Inactive' },
                { value: 'UNDER_MAINTENANCE', label: 'Under Maintenance' },
                { value: 'PENDING_VERIFICATION', label: 'Pending Verification' },
                { value: 'ARCHIVED', label: 'Archived' },
              ]}
              className="w-48"
            />
            <Input
              placeholder="County"
              value={countyFilter}
              onChange={(e) => {
                setCountyFilter(e.target.value);
                setPage(1);
              }}
              className="w-40"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <RegisterTable label="Properties">
            <TableHeader>
              <TableRow>
                <TableHead>Reference</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Classification</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Location</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-32">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-8">
                    <Loader2 className="mx-auto h-8 w-8 animate-spin text-gray-400" />
                  </TableCell>
                </TableRow>
              ) : properties.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-8 text-gray-500">
                    No properties found
                  </TableCell>
                </TableRow>
              ) : (
                properties.map((property) => (
                  <TableRow key={property.id}>
                    <TableCell className="font-mono text-sm">{property.reference}</TableCell>
                    <TableCell className="font-medium">{property.name}</TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {getClassificationIcon(property.classification)}
                        {property.classification}
                      </Badge>
                    </TableCell>
                    <TableCell>{property.type}</TableCell>
                    <TableCell className="text-gray-500 text-sm dark:text-slate-400">
                      {property.city || property.county || '—'}
                    </TableCell>
                    <TableCell>
                      <Badge variant={getStatusBadgeVariant(property.status)}>
                        {property.status.replace('_', ' ')}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => navigate(`/properties/${property.id}`)}
                        disabled={!canRead}
                        title="View"
                      >
                        <Eye className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </RegisterTable>
        </div>

        {total > limit && (
          <div className="p-4 border-t border-gray-200">
            <Pagination
              currentPage={page}
              totalPages={Math.ceil(total / limit)}
              onPageChange={setPage}
            />
          </div>
        )}
      </Card>
    </div>
  );
}
