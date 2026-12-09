import { redirect } from 'next/navigation';
import { hasMinimumRole } from '@clauseguard/shared';
import { DashboardWorkspace } from '../../../components/dashboard-workspace';
import { getSessionContext } from '../../../lib/auth';
import {
  ensureDemoSeeded,
  listOrganizationDocuments,
} from '../../../lib/documents';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const session = await getSessionContext();
  if (!session) {
    redirect('/login');
  }

  if (
    session.organization.isDemo ||
    session.organization.slug === 'clauseguard-demo'
  ) {
    await ensureDemoSeeded(session.organization.id);
  }

  const initialData = await listOrganizationDocuments(session);
  const canUpload = hasMinimumRole(session.role, 'MEMBER');

  return (
    <DashboardWorkspace
      organizationName={session.organization.name}
      organizationSlug={session.organization.slug}
      userRole={session.role}
      canUpload={canUpload}
      initialDocuments={initialData.documents}
      initialQuota={initialData.quota}
    />
  );
}