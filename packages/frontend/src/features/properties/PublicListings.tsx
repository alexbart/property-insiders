import { ArrowLeft, ArrowRight, Building2, ImageIcon, MapPin, Search, Trees } from 'lucide-react';
import { CompanyLogo } from '@/components/ui/CompanyLogo';
import { Badge } from '@/components/ui/Badge';
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableCell,
} from '@/components/ui/Table';
import { ListingPhotoEditor } from './ListingPhotoEditor';
import { PublicEnquiry } from './ListingEnquiries';
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { env } from '@/lib/api/env';
import { apiClient } from '@/lib/api';
import { EntitySelector } from '@/components/ui/EntitySelector';
import { getProperty, listProperties } from '@/features/properties/api';
import type { PropertyMedia } from '@/features/properties/types';
import { unitsApi } from '@/features/units/api';

type Kind = 'RENTAL' | 'LAND' | 'PROPERTY';
type Listing = {
  id: string;
  kind: Kind;
  title: string;
  description: string;
  area: string;
  price: string;
  acreage: string | null;
  unitType: string | null;
  photoIds: string[];
};
type ListingPage<T> = { listings: T[]; hasMore: boolean };
type StaffListing = Listing & { propertyId: string; status: 'DRAFT' | 'PUBLISHED' | 'WITHDRAWN' };
const control =
  'rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900';
const action =
  'rounded-lg bg-blue-800 px-4 py-2 font-medium text-white disabled:opacity-50';
const base = env.VITE_API_URL.replace(/\/$/, '');
const publicPath = '/public/listings';
const adminPath = '/admin/listings';
const currency = new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  currencyDisplay: 'code',
});

async function catalogue<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(base + publicPath + path, {
    signal,
    credentials: 'omit',
  });
  if (!response.ok)
    throw new Error(
      response.status === 404 || response.status === 400
        ? 'This listing is unavailable.'
        : 'Could not load listings. Please try again.',
    );
  return response.json() as Promise<T>;
}

function Photo({
  listing,
  id,
  className,
}: {
  listing: Listing;
  id: string;
  className: string;
}) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <div className="grid h-full place-items-center bg-stone-100 px-4 text-sm text-slate-600">
      Photo unavailable
    </div>
  ) : (
    <img
      className={className}
      loading="lazy"
      alt={listing.title}
      src={base + publicPath + '/' + listing.id + '/photos/' + id}
      onError={() => setFailed(true)}
    />
  );
}

function Price({ listing }: { listing: Listing }) {
  return (
    <p className="text-2xl font-bold tracking-tight text-blue-950">
      {currency.format(Number(listing.price))}
      {listing.kind === 'RENTAL' && <span className="ml-1 text-sm font-normal text-slate-600">/ month</span>}
    </p>
  );
}

function listingType(listing: Listing) {
  if (listing.kind === 'LAND') return 'Land for sale';
  return listing.kind === 'RENTAL' ? 'For rent' : 'Property';
}

function listingSize(listing: Listing) {
  if (listing.kind === 'LAND' && listing.acreage) {
    return new Intl.NumberFormat('en-KE', { maximumFractionDigits: 4 }).format(Number(listing.acreage)) + ' acres';
  }
  return listing.unitType?.replace(/_/g, ' ').toLowerCase() ?? '';
}

function ListingGallery({ listing }: { listing: Listing }) {
  const [current, setCurrent] = useState(listing.photoIds[0]);
  if (!current) return null;

  return (
    <section aria-label="Listing photos" className="space-y-3">
      <div className="aspect-video overflow-hidden rounded-2xl bg-stone-100">
        <Photo key={current} id={current} listing={listing} className="h-full w-full object-contain" />
      </div>
      {listing.photoIds.length > 1 && (
        <div className="flex gap-2 overflow-x-auto p-1">
          {listing.photoIds.map((photo, index) => (
            <button
              key={photo}
              type="button"
              aria-label={'View photo ' + (index + 1)}
              aria-pressed={photo === current}
              onClick={() => setCurrent(photo)}
              className="aspect-video w-24 shrink-0 overflow-hidden rounded-lg border-2 border-transparent aria-pressed:border-teal-700"
            >
              <Photo id={photo} listing={listing} className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function ListingCard({ listing }: { listing: Listing }) {
  const photo = listing.photoIds[0];
  const size = listingSize(listing);
  return (
    <article className="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm transition-shadow hover:shadow-lg">
      <Link
        aria-label={'View ' + listing.title}
        to={'/browse/' + listing.id}
        className="relative block aspect-[16/10] overflow-hidden bg-stone-100"
      >
        {photo ? (
          <Photo key={photo} id={photo} listing={listing} className="h-full w-full object-cover transition-transform duration-300 motion-safe:group-hover:scale-105" />
        ) : (
          <span className="grid h-full place-items-center text-slate-500">
            <span className="grid justify-items-center gap-2 text-sm">
              <ImageIcon className="h-7 w-7" aria-hidden="true" /> No photo listed
            </span>
          </span>
        )}
        <span className="absolute left-4 top-4 rounded-full bg-white px-3 py-1 text-xs font-semibold text-blue-950 shadow-sm">
          {listingType(listing)}
        </span>
      </Link>
      <div className="flex flex-1 flex-col gap-3 p-5">
        <Price listing={listing} />
        <h3 className="break-words text-lg font-semibold leading-snug text-slate-950">
          <Link to={'/browse/' + listing.id} className="hover:underline">{listing.title}</Link>
        </h3>
        <p className="flex items-start gap-1.5 break-words text-sm text-slate-600">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-blue-800" aria-hidden="true" />
          {listing.area}
        </p>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-stone-100 pt-4">
          {size && <span className="rounded-full bg-stone-100 px-3 py-1 text-xs font-medium capitalize text-slate-700">{size}</span>}
          <Link to={'/browse/' + listing.id} aria-label={'View details for ' + listing.title} className="ml-auto inline-flex items-center gap-2 text-sm font-semibold text-blue-800 hover:underline">
            View details <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </article>
  );
}

export function PublicCatalogue() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const [list, setList] = useState<ListingPage<Listing>>();
  const [detail, setDetail] = useState<Listing>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const query = params.toString();
  const pageNumber = Number(params.get('page') ?? 1);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setDetail(undefined);
    setList(undefined);
    const load = id
      ? catalogue<Listing>(
          '/' + encodeURIComponent(id),
          controller.signal,
        ).then(setDetail)
      : catalogue<ListingPage<Listing>>('?' + query, controller.signal).then(
          setList,
        );
    void load
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setError(
            cause instanceof Error ? cause.message : 'Could not load listings.',
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id, query]);

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const next = new URLSearchParams();
    for (const key of ['kind', 'area', 'minPrice', 'maxPrice']) {
      const value = String(values.get(key) ?? '').trim();
      if (value) next.set(key, value);
    }
    setParams(next);
  }
  function page(nextPage: number) {
    const next = new URLSearchParams(params);
    next.set('page', String(nextPage));
    setParams(next);
  }

  const currentKind = params.get('kind') ?? '';
  const activeFilters = ['area', 'minPrice', 'maxPrice'].some((key) => params.has(key));
  const categoryLinks = [
    { name: 'All listings', value: '', icon: null },
    { name: 'Rentals', value: 'RENTAL', icon: Building2 },
    { name: 'Land for sale', value: 'LAND', icon: Trees },
    { name: 'Property', value: 'PROPERTY', icon: Building2 },
  ];
  const categoryUrl = (value: string) => {
    const next = new URLSearchParams(id ? '' : params);
    next.delete('page');
    if (value) next.set('kind', value);
    else next.delete('kind');
    return '/browse' + (next.size ? '?' + next.toString() : '');
  };
  const resultTitle = currentKind === 'RENTAL' ? 'Rental listings' :
    currentKind === 'LAND' ? 'Land listings' :
    currentKind === 'PROPERTY' ? 'Property listings' : 'Available listings';

  return (
    <div className="flex min-h-screen flex-col bg-stone-50 text-slate-900">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3 sm:px-7">
          <Link to="/browse" className="flex items-center gap-3 text-blue-950">
            <CompanyLogo className="h-12 w-12" decorative />
            <span className="text-lg font-bold tracking-tight">Property Insiders</span>
          </Link>
          <Link to="/login" className="rounded-lg border border-stone-200 px-3 py-2 text-sm font-semibold text-blue-950 hover:bg-stone-50">
            Staff and client sign-in
          </Link>
        </div>
      </header>

      {!id && (
        <div className="bg-blue-950 text-white">
          <section aria-labelledby="storefront-heading">
            <div className="mx-auto max-w-7xl px-4 pb-8 pt-10 sm:px-7 sm:pt-14">
              <h1 id="storefront-heading" className="max-w-3xl text-4xl font-bold tracking-tight sm:text-5xl">
                Find rentals, land and property
              </h1>
              <p className="mt-3 flex items-center gap-2 text-blue-100">
                <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                Eldama Ravine, Kenya
              </p>
            </div>
          </section>
          <section aria-labelledby="storefront-about" className="border-t-4 border-red-600 bg-blue-50 text-blue-950">
            <div className="mx-auto max-w-7xl px-4 py-7 sm:px-7 sm:py-9">
              <h2 id="storefront-about" className="text-sm font-semibold text-red-700">About Us</h2>
              <p className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">Building Value, Securing Your Future.</p>
              <p className="mt-2 max-w-prose text-sm leading-relaxed text-slate-700 sm:text-base">
                Property Insiders Commercial Agency Ltd. connects you with verified plots,
                commercial spaces, and construction solutions across Eldama Ravine.
              </p>
            </div>
          </section>
          <div className="mx-auto max-w-7xl px-4 py-6 sm:px-7">
            <nav aria-label="Listing categories" className="flex flex-wrap gap-2">
              {categoryLinks.map(({ name, value, icon: Icon }) => (
                <Link key={name} to={categoryUrl(value)} aria-current={currentKind === value ? 'page' : undefined}
                  className="inline-flex items-center gap-2 rounded-full border border-white/30 px-4 py-2 text-sm font-semibold hover:bg-white/10 aria-[current=page]:border-red-700 aria-[current=page]:bg-red-700 aria-[current=page]:text-white">
                  {Icon && <Icon className="h-4 w-4" aria-hidden="true" />}
                  {name}
                </Link>
              ))}
            </nav>
            <form key={query} onSubmit={filter} className="mt-5 grid gap-3 rounded-2xl bg-white p-4 text-slate-900 sm:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr_auto] lg:items-end">
              <input type="hidden" name="kind" value={currentKind} />
              <label className="grid min-w-0 gap-1 text-sm font-semibold">
                Area
                <input className={control} name="area" placeholder="e.g. Eldama Ravine" maxLength={100}
                  defaultValue={params.get('area') ?? ''} />
              </label>
              <label className="grid min-w-0 gap-1 text-sm font-semibold">
                Minimum price (KES)
                <input className={control} name="minPrice" type="number" min="0.01" step="0.01"
                  defaultValue={params.get('minPrice') ?? ''} />
              </label>
              <label className="grid min-w-0 gap-1 text-sm font-semibold">
                Maximum price (KES)
                <input className={control} name="maxPrice" type="number" min="0.01" step="0.01"
                  defaultValue={params.get('maxPrice') ?? ''} />
              </label>
              <button className={action + ' inline-flex items-center justify-center gap-2'}>
                <Search className="h-4 w-4" aria-hidden="true" /> Search listings
              </button>
            </form>
          </div>
        </div>
      )}

      <main className="mx-auto w-full max-w-7xl flex-1 space-y-6 px-4 py-8 sm:px-7">
        {id && (
          <Link to="/browse" className="inline-flex items-center gap-2 text-sm font-semibold text-blue-800 hover:underline">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Browse all listings
          </Link>
        )}
        {!id && (
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-2xl font-bold tracking-tight">{resultTitle}</h2>
              {list && <p className="mt-1 text-sm text-slate-600">
                {list.listings.length} {list.listings.length === 1 ? 'listing' : 'listings'} on this page
              </p>}
            </div>
            {activeFilters && (
              <Link to={currentKind ? '/browse?kind=' + currentKind : '/browse'} className="text-sm font-semibold text-blue-800 underline">
                Clear search filters
              </Link>
            )}
          </div>
        )}
        {loading && <p role="status">Loading listings…</p>}
        {error && <p role="alert" className="rounded-xl border border-stone-200 bg-white p-4">{error}</p>}
        {detail && (
          <article className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-5">
              <header className="space-y-2">
                <span className="inline-block rounded-full bg-blue-100 px-3 py-1 text-sm font-semibold text-blue-950">{listingType(detail)}</span>
                <h1 className="break-words text-3xl font-bold tracking-tight sm:text-4xl">{detail.title}</h1>
                <p className="flex items-center gap-2 text-slate-600">
                  <MapPin className="h-4 w-4 shrink-0 text-blue-800" aria-hidden="true" /> {detail.area}
                </p>
              </header>
              <ListingGallery key={detail.id} listing={detail} />
              <section className="rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
                <h2 className="mb-3 text-xl font-bold">About this listing</h2>
                <p className="whitespace-pre-wrap break-words leading-relaxed text-slate-700">{detail.description}</p>
              </section>
            </div>
            <aside aria-label="Price and enquiry" className="space-y-4 self-start rounded-2xl border border-stone-200 bg-white p-5 shadow-sm lg:sticky lg:top-6">
              <Price listing={detail} />
              {listingSize(detail) && <p className="capitalize text-slate-600">{listingSize(detail)}</p>}
              <PublicEnquiry key={detail.id} listingId={detail.id} title={detail.title} />
            </aside>
          </article>
        )}
        {list && (
          <>
            {!list.listings.length && (
              <p className="rounded-2xl border border-stone-200 bg-white p-8 text-slate-600">No available listings match these filters.</p>
            )}
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {list.listings.map((listing) => <ListingCard key={listing.id} listing={listing} />)}
            </div>
            {(pageNumber > 1 || list.hasMore) && (
              <nav aria-label="Listing pages" className="flex items-center justify-center gap-3">
                {pageNumber > 1 && <button className={control} onClick={() => page(pageNumber - 1)}>Previous</button>}
                <span className="text-sm text-slate-700">Page {pageNumber}</span>
                {list.hasMore && pageNumber < 1000 && <button className={control} onClick={() => page(pageNumber + 1)}>Next</button>}
              </nav>
            )}
          </>
        )}
      </main>

      <footer className="border-t border-stone-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-sm text-slate-600 sm:px-7">
          <p>Property Insiders Commercial Agency Ltd. · Eldama Ravine, Kenya</p>
          <a href="tel:+254723030033" className="font-semibold text-blue-800 hover:underline">+254 723 030 033</a>
        </div>
      </footer>
    </div>
  );
}

export function AdminListings() {
  const [kind, setKind] = useState<Kind>('RENTAL');
  const [propertyId, setPropertyId] = useState('');
  const [unitId, setUnitId] = useState('');
  const [photos, setPhotos] = useState<PropertyMedia[]>([]);
  const [selectedPhotos, setSelectedPhotos] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [results, setResults] = useState<ListingPage<StaffListing>>();
  const [editing, setEditing] = useState<StaffListing>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void apiClient
      .get<ListingPage<StaffListing>>(adminPath, {
        params: { page },
        signal: controller.signal,
      })
      .then(({ data }) => {
        if (!controller.signal.aborted) setResults(data);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError('Could not load staff listings.');
      });
    return () => controller.abort();
  }, [page, refresh]);

  useEffect(() => {
    if (!propertyId) return;
    let current = true;
    void getProperty(propertyId)
      .then((property) => {
        if (current)
          setPhotos(
            (property.media ?? []).filter(({ storageKey }) =>
              storageKey.startsWith('cloudinary:'),
            ),
          );
      })
      .catch(() => {
        if (current) setError('Could not load property photos.');
      });
    return () => {
      current = false;
    };
  }, [propertyId]);

  const searchListingProperties = useCallback(async (search: string) => {
    const result = await listProperties({
      search,
      limit: 30,
      ...(kind === 'LAND' ? { type: 'LAND_PARCEL' as const } : {}),
    });
    return result.properties
      .filter(
        (property) =>
          (property.type === 'LAND_PARCEL') === (kind === 'LAND'),
      )
      .map(({ id, name, reference }) => ({
        id,
        label: reference + ' · ' + name,
      }));
  }, [kind]);

  const searchAvailableUnits = useCallback(async (search: string) => {
    const result = await unitsApi.listByProperty(propertyId, {
      search,
      limit: 30,
      status: 'AVAILABLE',
    });
    return result.units.map(({ id, reference }) => ({
      id,
      label: reference,
    }));
  }, [propertyId]);

  function selectProperty(id: string) {
    setPropertyId(id);
    setUnitId('');
    setPhotos([]);
    setSelectedPhotos([]);
  }

  async function save(suffix: string, body?: object) {
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      await apiClient.post(adminPath + suffix, body);
      setFeedback(
        suffix
          ? 'Listing status updated.'
          : 'Draft saved. Review the public details before publishing.',
      );
      setRefresh((value) => value + 1);
      return true;
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not save the listing.',
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  function createDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    void save('', {
      kind,
      propertyId,
      title: values.get('title'),
      description: values.get('description'),
      area: values.get('area'),
      price: values.get('price'),
      photoIds: selectedPhotos,
      ...(kind === 'RENTAL' ? { unitId } : {}),
      ...(kind === 'LAND' ? { acreage: values.get('acreage') } : {}),
    }).then((saved) => {
      if (saved) {
        form.reset();
        selectProperty('');
        setPage(1);
      }
    });
  }

  return (
    <section className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">Property listings</h1>
        <Link className="underline" to="/browse">
          Open the public catalogue
        </Link>
      </header>
      <form
        onSubmit={createDraft}
        className="grid max-w-2xl gap-3 rounded-xl border p-4"
      >
        <h2 className="text-lg font-semibold">Create a draft</h2>
        <label className="grid gap-1">
          Listing type
          <select
            className={control}
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as Kind);
              selectProperty('');
            }}
          >
            <option value="RENTAL">Rental unit</option>
            <option value="LAND">Land for sale</option>
            <option value="PROPERTY">Property</option>
          </select>
        </label>
        <EntitySelector
          key={kind}
          label={kind === 'LAND' ? 'Land parcel' : 'Property'}
          controlClass={control}
          required
          value={propertyId}
          onChange={selectProperty}
          preload
          search={searchListingProperties}
        />
        {kind === 'RENTAL' && (
          <EntitySelector
            key={propertyId}
            label="Available unit"
            controlClass={control}
            disabled={!propertyId}
            required
            value={unitId}
            onChange={setUnitId}
            preload
            search={searchAvailableUnits}
          />
        )}
        <label className="grid gap-1">
          Public title
          <input
            className={control}
            name="title"
            minLength={3}
            maxLength={120}
            required
          />
        </label>
        <label className="grid gap-1">
          Approximate public area
          <input
            className={control}
            name="area"
            minLength={2}
            maxLength={100}
            required
          />
        </label>
        <label className="grid gap-1">
          Public description
          <textarea
            className={control}
            name="description"
            minLength={10}
            maxLength={3000}
            required
          />
        </label>
        <label className="grid gap-1">
          {kind === 'RENTAL' ? 'Monthly rent (KES)' : 'Advertised price (KES)'}
          <input
            className={control}
            name="price"
            type="number"
            min="0.01"
            max="9999999999.99"
            step="0.01"
            required
          />
        </label>
        {kind === 'LAND' && (
          <label className="grid gap-1">
            Parcel area (acres)
            <input
              className={control}
              name="acreage"
              type="number"
              min="0.0001"
              max="99999999.9999"
              step="0.0001"
              required
            />
          </label>
        )}
        {photos.length > 0 && (
          <fieldset className="space-y-1">
            <legend>Approve up to eight photos for public display</legend>
            {photos.map((photo) => (
              <label key={photo.id} className="flex gap-2">
                <input
                  type="checkbox"
                  checked={selectedPhotos.includes(photo.id)}
                  disabled={
                    selectedPhotos.length >= 8 &&
                    !selectedPhotos.includes(photo.id)
                  }
                  onChange={(event) =>
                    setSelectedPhotos((current) =>
                      event.target.checked
                        ? [...current, photo.id]
                        : current.filter((id) => id !== photo.id),
                    )
                  }
                />
                {photo.fileName}
              </label>
            ))}
          </fieldset>
        )}
        <button
          className={action}
          disabled={busy || !propertyId || (kind === 'RENTAL' && !unitId)}
        >
          Save draft
        </button>
      </form>
      {editing && <ListingPhotoEditor
        key={editing.id}
        listing={editing}
        onClose={() => setEditing(undefined)}
        onSave={() => {
          setEditing(undefined);
          setFeedback('Listing photos updated.');
          setRefresh((value) => value + 1);
        }}
      />}
      {error && <p role="alert">{error}</p>}
      {feedback && <p role="status">{feedback}</p>}
      <h2 id="listing-register-heading" className="text-lg font-semibold">
        Review and publish
      </h2>
      <div
        className="rounded-lg border dark:border-slate-700"
        role="region"
        aria-labelledby="listing-register-heading"
        tabIndex={0}
      >
        <Table aria-label="Listing records" className="min-w-[51rem] text-left">
          <TableHeader className="bg-gray-50 text-gray-700 dark:bg-slate-800 dark:text-slate-200">
            <TableRow className="dark:border-slate-700 hover:bg-transparent">
              {['Listing', 'Area', 'Price', 'Status', 'Actions'].map(
                (column) => (
                  <th
                    key={column}
                    scope="col"
                    className="whitespace-nowrap px-4 py-3 font-semibold"
                  >
                    {column}
                  </th>
                ),
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {results?.listings.map((listing) => (
              <TableRow
                key={listing.id}
                className="dark:border-slate-700 dark:hover:bg-slate-800/60"
              >
                <th
                  scope="row"
                  className="max-w-lg px-4 py-3 text-left font-medium"
                >
                  {listing.title}
                  <p className="mt-1 whitespace-pre-wrap break-words text-xs font-normal text-gray-600 dark:text-slate-300">
                    {listing.description}
                  </p>
                </th>
                <TableCell className="py-3">
                  {listing.area}
                  <span className="mt-1 block text-xs text-gray-600 dark:text-slate-300">
                    {listing.photoIds.length} approved photos
                  </span>
                </TableCell>
                <TableCell className="whitespace-nowrap py-3">
                  {currency.format(Number(listing.price))}
                  <span className="mt-1 block text-xs text-gray-600 dark:text-slate-300">
                    {listing.kind === 'RENTAL'
                      ? 'Per month'
                      : listing.kind === 'LAND' ? listing.acreage + ' acres' : 'Advertised price'}
                  </span>
                </TableCell>
                <TableCell className="py-3">
                  <Badge
                    size="sm"
                    className="capitalize"
                    variant={
                      listing.status === 'PUBLISHED'
                        ? 'success'
                        : listing.status === 'DRAFT'
                          ? 'warning'
                          : 'default'
                    }
                  >
                    {listing.status.toLowerCase()}
                  </Badge>
                </TableCell>
                <TableCell className="py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {listing.status !== 'WITHDRAWN' && (
                      <button className={control} disabled={busy} onClick={() => setEditing(listing)}>
                        Review / Edit
                      </button>
                    )}
                    {listing.status === 'DRAFT' && (
                      <button
                        className={action}
                        disabled={busy}
                        onClick={() => void save('/' + listing.id + '/publish')}
                      >
                        Publish listing
                      </button>
                    )}
                    {listing.status === 'PUBLISHED' && (
                      <Link className="underline" to={'/browse/' + listing.id}>
                        View public listing
                      </Link>
                    )}
                    {listing.status !== 'WITHDRAWN' && (
                      <button
                        className={control}
                        disabled={busy}
                        onClick={() =>
                          void save('/' + listing.id + '/withdraw')
                        }
                      >
                        Withdraw listing
                      </button>
                    )}
                    {listing.status === 'WITHDRAWN' && (
                      <span aria-label="No actions available">—</span>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {results?.listings.length === 0 && (
              <TableRow>
                <TableCell colSpan={5}>No listing records.</TableCell>
              </TableRow>
            )}
            {!results && !error && (
              <TableRow>
                <TableCell colSpan={5}>
                  <span role="status">Loading listings…</span>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      <div className="flex gap-3">
        {page > 1 && (
          <button className={control} onClick={() => setPage(page - 1)}>
            Previous
          </button>
        )}
        {results?.hasMore && page < 1000 && (
          <button className={control} onClick={() => setPage(page + 1)}>
            Next
          </button>
        )}
      </div>
    </section>
  );
}
