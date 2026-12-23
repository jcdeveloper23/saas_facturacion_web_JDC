import { Routes } from '@angular/router';
import { permissionGuard } from '../../core/guards/permission.guard';
import { inventoryPermissionGuard } from './shared/inventory-permission.guard';

/** Documentos de inventario (Bajar stock, Ingreso, Toma física): lista, nuevo y ficha. */
function stockDocumentRoutes(path: string, docType: string, title: string, form: 'movement' | 'count'): Routes[number] {
  return {
    path,
    data: { docType, title },
    children: [
      {
        path: '',
        loadComponent: () => import('./documents/stock-documents-list.component').then(m => m.StockDocumentsListComponent),
      },
      {
        path: 'new',
        canActivate: [inventoryPermissionGuard],
        data: { stockPermission: 'stock.create', title: `Nuevo · ${title}` },
        loadComponent: () => form === 'count'
          ? import('./documents/physical-count/physical-count-form.component').then(m => m.PhysicalCountFormComponent)
          : import('./documents/stock-movement-form.component').then(m => m.StockMovementFormComponent),
      },
      // Toma física en borrador: se sigue contando.
      ...(form === 'count' ? [{
        path: ':id/edit',
        canActivate: [inventoryPermissionGuard],
        data: { stockPermission: 'stock.create', title },
        loadComponent: () =>
          import('./documents/physical-count/physical-count-form.component').then(m => m.PhysicalCountFormComponent),
      }] : []),
      {
        path: ':id',
        loadComponent: () => import('./documents/stock-document-detail.component').then(m => m.StockDocumentDetailComponent),
      },
    ],
  };
}

export const STOCK_ROUTES: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./stock-overview.component').then(m => m.StockOverviewComponent),
    data: { title: 'Inventario' }
  },
  {
    path: 'movements',
    loadComponent: () =>
      import('./stock-movements.component').then(m => m.StockMovementsComponent),
    data: { title: 'Movimientos de Stock' }
  },

  // ── Inventario de Conectate (2026-12-23): mismas opciones y datos ──────
  stockDocumentRoutes('issues', 'issue', 'Bajar stock', 'movement'),
  stockDocumentRoutes('receipts', 'receipt', 'Ingreso de inventario', 'movement'),
  stockDocumentRoutes('physical-counts', 'physicalCount', 'Toma física de inventario', 'count'),
  {
    path: 'price-change',
    canActivate: [permissionGuard],
    data: { permissions: ['products.view'], title: 'Cambio masivo de precios' },
    loadComponent: () => import('./pricing/bulk-price-change.component').then(m => m.BulkPriceChangeComponent),
  },
  {
    path: 'categories',
    canActivate: [permissionGuard],
    data: { permissions: ['products.view'], title: 'Categoría de productos' },
    loadComponent: () => import('./categories/product-categories.component').then(m => m.ProductCategoriesComponent),
  },
  {
    path: 'combos',
    canActivate: [permissionGuard],
    data: { permissions: ['products.view'], title: 'Combos' },
    children: [
      { path: '', loadComponent: () => import('./combos/combos-list.component').then(m => m.CombosListComponent) },
      { path: ':id', loadComponent: () => import('./combos/combo-form.component').then(m => m.ComboFormComponent) },
    ],
  },
  {
    path: 'waybills',
    data: { title: 'Guía de remisión' },
    children: [
      { path: '', loadComponent: () => import('./waybills/waybills-list.component').then(m => m.WaybillsListComponent) },
      { path: 'new', loadComponent: () => import('./waybills/waybill-form.component').then(m => m.WaybillFormComponent) },
      { path: ':id', loadComponent: () => import('./waybills/waybill-detail.component').then(m => m.WaybillDetailComponent) },
      { path: ':id/edit', loadComponent: () => import('./waybills/waybill-form.component').then(m => m.WaybillFormComponent) },
    ],
  },
  {
    path: 'units',
    canActivate: [permissionGuard],
    data: { permissions: ['products.view'], title: 'Unidades de compra/venta' },
    loadComponent: () => import('./units/product-units.component').then(m => m.ProductUnitsComponent),
  },
  {
    path: 'cost-recalculation',
    data: { title: 'Recálculo de costos' },
    loadComponent: () => import('./costs/cost-recalculation.component').then(m => m.CostRecalculationComponent),
  },
  {
    path: 'transfers',
    data: { title: 'Traspasos entre bodegas' },
    children: [
      { path: '', loadComponent: () => import('./transfers/transfers-list.component').then(m => m.TransfersListComponent) },
      {
        path: 'new',
        canActivate: [inventoryPermissionGuard],
        data: { stockPermission: 'stock.create', title: 'Nuevo traspaso' },
        loadComponent: () => import('./transfers/transfer-form.component').then(m => m.TransferFormComponent),
      },
      { path: ':id', loadComponent: () => import('./transfers/transfer-form.component').then(m => m.TransferFormComponent) },
    ],
  },
];
