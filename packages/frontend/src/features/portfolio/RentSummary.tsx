import { Card } from '@/components/ui/Card';
import { format, type Row } from './portfolio-api';

export function RentSummary({ metrics }: { metrics: Row }) {
  return (
    <Card className="space-y-2 p-4">
      <h2 className="font-semibold">Monthly rental projections</h2>
      <p>
        Gross contractual rent{' '}
        <strong>
          {format(metrics['contractual_rent'], 'contractual_rent')}
        </strong>
      </p>
      <p>
        Available-unit asking rent{' '}
        <strong>
          {format(metrics['available_asking_rent'], 'available_asking_rent')}
        </strong>
      </p>
      <p className="text-sm text-gray-600">
        Contractual projections and asking rent are shown separately from actual
        collections.
      </p>
    </Card>
  );
}
