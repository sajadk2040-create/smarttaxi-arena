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

/** True only when a GLOBAL grant carries the permission (scoped grants do not count). */
export function canGlobal(grants: Grant[], code: string): boolean {
  return grants.some((g) => g.scopeType === 'GLOBAL' && g.permissions.includes(code));
}

export function allPermissions(grants: Grant[]): string[] {
  return [...new Set(grants.flatMap((g) => g.permissions))].sort();
}

export function globalPermissions(grants: Grant[]): string[] {
  return [...new Set(grants.filter((g) => g.scopeType === 'GLOBAL').flatMap((g) => g.permissions))].sort();
}

/** 'ALL' for a GLOBAL grant, otherwise the ids of the scopes of that type where the permission is held. */
export function allowedScopeIds(
  grants: Grant[],
  code: string,
  type: Exclude<ScopeType, 'GLOBAL'>,
): 'ALL' | string[] {
  if (canGlobal(grants, code)) return 'ALL';
  return [
    ...new Set(
      grants
        .filter((g) => g.scopeType === type && g.scopeId !== null && g.permissions.includes(code))
        .map((g) => g.scopeId as string),
    ),
  ];
}
