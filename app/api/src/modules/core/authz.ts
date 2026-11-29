export type ScopeType = 'GLOBAL' | 'REGION' | 'ORGANIZATION' | 'SHOP';

export type Grant = {
  roleCode: string;
  scopeType: ScopeType;
  scopeId: string | null;
  permissions: string[];
};

export type Scope = { type: Exclude<ScopeType, 'GLOBAL'>; id: string };

/**
 * Without a scope: true if any grant carries the permission.
 * With a scope: true for a GLOBAL grant or a grant on exactly that scope.
 */
export function can(grants: Grant[], code: string, scope?: Scope): boolean {
  return grants.some(
    (g) =>
      g.permissions.includes(code) &&
      (scope === undefined ||
        g.scopeType === 'GLOBAL' ||
        (g.scopeType === scope.type && g.scopeId === scope.id)),
  );
}

export function allPermissions(grants: Grant[]): string[] {
  return [...new Set(grants.flatMap((g) => g.permissions))].sort();
}
