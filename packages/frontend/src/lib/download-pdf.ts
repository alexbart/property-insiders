import { apiClient } from '@/lib/api';

export async function downloadPdf(endpoint: string, filename: string) {
  const { data } = await apiClient.get<Blob>(endpoint, { responseType: 'blob' });
  const url = URL.createObjectURL(data);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
