import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { toObservable } from '@angular/core/rxjs-interop';
import { filter, map, take } from 'rxjs';

import { AuthService } from '../../../core/services/auth.service';
import { PermissionsService } from '../../../core/services/permissions.service';
import { InventoryAccessService } from './inventory-access.service';

/**
 * Como `permissionGuard`, pero con la regla de Inventario: **el administrador
 * siempre puede**, aunque la empresa le haya quitado el permiso a su rol.
 *
 * Uso: `canActivate: [inventoryPermissionGuard], data: { stockPermission: 'stock.create' }`.
 */
export const inventoryPermissionGuard: CanActivateFn = (route, state) => {
  const auth = inject(AuthService);
  const perms = inject(PermissionsService);
  const access = inject(InventoryAccessService);
  const router = inject(Router);

  if (!auth.isAuthenticated()) {
    router.navigate(['/login'], { queryParams: { returnUrl: state.url } });
    return false;
  }
  const required = route.data?.['stockPermission'] as string | undefined;
  if (!required) return true;

  const allowed = (): boolean => {
    switch (required) {
      case 'stock.create': return access.canCreateStock();
      case 'stock.edit': return access.canEditStock();
      case 'stock.delete': return access.canDeleteStock();
      default: return access.isAdmin() || perms.permissions().includes(required);
    }
  };

  // Los permisos de un rol de empresa llegan de Firestore: se espera a tenerlos.
  return toObservable(perms.permissionsReady).pipe(
    filter(ready => ready),
    take(1),
    map(() => allowed() || router.createUrlTree(['/unauthorized'])),
  );
};
