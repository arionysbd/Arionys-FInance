'use client';
import { Building2 } from 'lucide-react';
import CustomSelect from '@/components/UI/CustomSelect';
import { useEntities, useEntityScope, scopeOptions } from '@/lib/entityScope';

/**
 * Header control for choosing which entity of the group the page shows:
 * Consolidated, the parent company, or one subsidiary. Hidden when the company has no subsidiaries.
 */
export default function EntitySwitcher() {
  const entities = useEntities();
  const [scope, setScope] = useEntityScope();

  if (!entities.hasSubsidiaries) return null;

  return (
    <div className="entity-switcher">
      <CustomSelect
        size="sm"
        ariaLabel="Entity in view"
        icon={<Building2 size={15} />}
        value={scope}
        onChange={setScope}
        options={scopeOptions(entities)}
      />
      <style jsx>{`
        .entity-switcher { min-width: 220px; max-width: 280px; }
        @media (max-width: 1024px) {
          .entity-switcher { min-width: 200px; max-width: 100%; }
        }
      `}</style>
    </div>
  );
}
