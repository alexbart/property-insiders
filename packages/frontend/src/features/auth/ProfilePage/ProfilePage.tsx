import { useAuth } from '../AuthContext';
import { Card } from '@/components/ui/Card';
import { uatPasswordEnabled } from '@/lib/uat-password';

export function ProfilePage(): JSX.Element {
  const { user } = useAuth();
  return <Card className="max-w-xl space-y-4 p-6">
    <h1 className="text-2xl font-bold">My profile</h1>
    <dl className="space-y-2">
      <dt className="font-medium">Name</dt><dd>{user?.fullName || '—'}</dd>
      <dt className="font-medium">Email</dt><dd>{user?.email}</dd>
      <dt className="font-medium">Roles</dt><dd>{user?.roles.join(', ')}</dd>
    </dl>
    <p>{uatPasswordEnabled ? 'The UAT operator manages passwords.' :
      'To change your password, sign out and choose Reset password on the sign-in page.'}</p>
  </Card>;
}
