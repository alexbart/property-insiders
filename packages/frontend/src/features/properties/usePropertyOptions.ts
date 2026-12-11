import { useEffect, useState } from 'react';
import { listProperties, type Property } from './api';

type Option = Pick<Property, 'id' | 'name' | 'reference'>;

export function usePropertyOptions(enabled = true) {
  const [options, setOptions] = useState<Option[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setLoading(true);
    setError(false);

    async function load() {
      const properties = new Map<string, Option>();
      let page = 1;
      for (;;) {
        const result = await listProperties({ page, limit: 100 });
        if (!active) return;
        for (const { id, name, reference } of result.properties) {
          properties.set(id, { id, name, reference });
        }
        if (!result.properties.length || result.page * result.limit >= result.total) break;
        page += 1;
      }
      setOptions([...properties.values()].sort((a, b) =>
        a.name.localeCompare(b.name) || a.reference.localeCompare(b.reference),
      ));
    }

    void load().catch(() => {
      if (active) setError(true);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [enabled, attempt]);

  return { options, loading, error, retry: () => setAttempt(value => value + 1) };
}
