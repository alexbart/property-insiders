import { useId, useRef, useState } from 'react';
import { Button } from './Button';

export type EntityOption = { id: string; label: string };
type Props = {
  label: string;
  controlClass?: string;
  name?: string;
  value?: string;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  options?: EntityOption[];
  selected?: EntityOption | undefined;
  onChange?: (id: string) => void;
  search?: (query: string) => Promise<EntityOption[]>;
  searchLabel?: string;
  searchAction?: string;
  onQueryChange?: (query: string) => void;
};

export function EntitySelector({
  label, controlClass, name, value, required, disabled, placeholder = 'Select ' + label.toLowerCase(),
  options, selected, onChange, search, searchLabel = 'Search ' + label.toLowerCase(),
  searchAction = 'Search', onQueryChange,
}: Props): JSX.Element {
  const id = useId();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<EntityOption[]>([]);
  const [selection, setSelection] = useState<EntityOption>();
  const [status, setStatus] = useState<'loading' | 'done' | 'error'>();
  const latest = useRef(0);
  const source = search ? results : options ?? [];
  const active = selected?.id === value ? selected : selection?.id === value || value === undefined ? selection : undefined;
  const filtered = search || onQueryChange ? source : source.filter(({ label: text }) =>
    query.trim().toLowerCase().split(/\s+/).every((term) => text.toLowerCase().includes(term)));
  const visible = active && !filtered.some((item) => item.id === active.id) ? [active, ...filtered] : filtered;

  async function find() {
    if (!search || !query.trim()) return;
    const request = ++latest.current;
    setStatus('loading');
    try {
      const matches = await search(query.trim());
      if (request !== latest.current) return;
      setResults(matches);
      setStatus('done');
    } catch {
      if (request === latest.current) {
        setResults([]);
        setStatus('error');
      }
    }
  }

  return <div className="grid gap-1">
    <label htmlFor={id + '-search'}>{searchLabel}</label>
    <div className="flex items-center gap-2">
      <input id={id + '-search'} className={controlClass} value={query} disabled={disabled} maxLength={100}
        onChange={(event) => {
          setQuery(event.target.value);
          onQueryChange?.(event.target.value);
          latest.current++;
          setStatus(undefined);
          if (search) setResults([]);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            if (search) void find();
          }
        }} />
      {search && <Button type="button" variant="outline" disabled={disabled || !query.trim() || status === 'loading'}
        onClick={() => void find()}>{searchAction}</Button>}
    </div>
    {status === 'loading' && <span role="status">Searching…</span>}
    {status === 'error' && <span role="alert">Search failed. Try again.</span>}
    {status === 'done' && !results.length && <span role="status">No matching records.</span>}
    <label htmlFor={id}>{label}</label>
    <select id={id} className={controlClass} name={name} value={value ?? selection?.id ?? ''} required={required} disabled={disabled}
      onChange={(event) => {
        const next = event.target.value;
        setSelection(visible.find((item) => item.id === next));
        onChange?.(next);
      }}>
      <option value="">{placeholder}</option>
      {visible.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select>
  </div>;
}
