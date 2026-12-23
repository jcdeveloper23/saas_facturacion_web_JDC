import { Injectable, computed, inject } from '@angular/core';

import { AuthService } from '../../../core/services/auth.service';
import { PermissionsService } from '../../../core/services/permissions.service';

/**
 * Quién puede qué en Inventario. Mismas reglas que Conectate (2026-12-23):
 * los permisos salen del rol (PermissionsService: rol de la empresa → rol de
 * plataforma → ROLE_MATRIX) y **el administrador siempre puede**.
 *  - `stock.create`: crear y aplicar ingreso, baja, toma física y traspasos
 *    (incluye guardar el borrador de la toma y «Tomar acción») y generar la
 *    guía desde un traspaso;
 *  - `stock.edit`: datos sin efecto en stock (motivo, observación, adjuntos),
 *    editar o cancelar un borrador de traspaso, ubicación por bodega,
 *    corregir stock desde el kardex y los trabajos de recálculo de costos;
 *  - `stock.delete`: anular un documento aplicado y eliminar un borrador de toma;
 *  - precios y unidades: `products.edit`;
 *  - guías de remisión: los roles que emiten comprobantes (admin, contador, vendedor).
 */
@Injectable({ providedIn: 'root' })
export class InventoryAccessService {
  private auth = inject(AuthService);
  private perms = inject(PermissionsService);

  readonly role = computed(() => this.auth.user()?.role ?? '');
  readonly uid = computed(() => this.auth.user()?.uid ?? '');
  readonly userName = computed(() => {
    const u = this.auth.user();
    return (u?.displayName || u?.email || '').trim();
  });

  readonly isAdmin = computed(() => this.role() === 'admin' || this.role() === 'super_admin');
  /** Crear y aplicar movimientos de inventario (`stock.create`). */
  readonly canCreateStock = computed(() => this.allows('stock.create'));
  /** Editar sin mover existencias (`stock.edit`). */
  readonly canEditStock = computed(() => this.allows('stock.edit'));
  /** Anular documentos aplicados y borrar borradores de toma (`stock.delete`). */
  readonly canDeleteStock = computed(() => this.allows('stock.delete'));
  /** Puede hacer algo en inventario más allá de mirar. */
  readonly canWriteStock = computed(() => this.canCreateStock() || this.canEditStock() || this.canDeleteStock());
  readonly canEditProducts = computed(() => this.allows('products.edit'));
  readonly canManageWaybills = computed(() => ['admin', 'super_admin', 'accountant', 'seller'].includes(this.role()));

  private allows(permission: string): boolean {
    return this.isAdmin() || this.perms.permissions().includes(permission);
  }
}
