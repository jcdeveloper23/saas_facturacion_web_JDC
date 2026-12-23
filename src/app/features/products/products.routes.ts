import { Routes } from '@angular/router';
import { moduleGuard, planLimitGuard } from '../../core/guards';

export const PRODUCTS_ROUTES: Routes = [
  {
    path: '',
    canActivate: [moduleGuard],
    data: { module: 'products', title: 'Artículos' },
    loadComponent: () =>
      import('./products-list.component').then(m => m.ProductsListComponent)
  },
  {
    path: 'new',
    canActivate: [moduleGuard, planLimitGuard],
    data: { module: 'products', limitResource: 'products', title: 'Nuevo Artículo' },
    loadComponent: () =>
      import('./product-form.component').then(m => m.ProductFormComponent)
  },
  {
    path: ':id/edit',
    canActivate: [moduleGuard],
    data: { module: 'products', title: 'Editar Artículo' },
    loadComponent: () =>
      import('./product-form.component').then(m => m.ProductFormComponent)
  },
  {
    path: ':id/kardex',
    canActivate: [moduleGuard],
    data: { module: 'products', title: 'Kardex' },
    loadComponent: () =>
      import('./kardex/product-kardex.component').then(m => m.ProductKardexComponent)
  },
  {
    path: ':id/stock',
    canActivate: [moduleGuard],
    data: { module: 'products', title: 'Stock del artículo' },
    loadComponent: () =>
      import('./locations/product-stock.component').then(m => m.ProductStockComponent)
  },
  {
    path: ':id/suppliers',
    canActivate: [moduleGuard],
    data: { module: 'products', title: 'Proveedores del artículo' },
    loadComponent: () =>
      import('./suppliers/product-suppliers.component').then(m => m.ProductSuppliersComponent)
  }
];
