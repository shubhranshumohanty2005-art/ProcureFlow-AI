import { Sparkles } from 'lucide-react';
import { PageHeader, EmptyState } from '@/components/shared/DataStates';
import { Badge } from '@/components/ui/badge';

export function ModulePlaceholder({
  title,
  description,
  owner,
}: {
  title: string;
  description: string;
  owner: string;
}) {
  return (
    <div>
      <PageHeader
        title={title}
        description={description}
        badge={<Badge variant="brand">Stage 1 · {owner}</Badge>}
      />
      <EmptyState
        icon={<Sparkles className="h-5 w-5 text-[#4F46E5]" />}
        title={`${title} module scaffolded`}
        description="Schema, shared Zod contracts, RBAC middleware, and navigation routes are ready for parallel Stage 1 implementation."
      />
    </div>
  );
}
