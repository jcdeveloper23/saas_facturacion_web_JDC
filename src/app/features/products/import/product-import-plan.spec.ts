import { SheetRow } from '../../stock/shared/sheet-io';
import { ProductUnit } from '../../stock/units/units.service';
import { planProductImport, unitsToCreate } from './product-import-plan';

const plan = (rows: Record<string, string>[], units: ProductUnit[] = []) => planProductImport(
  rows.map((values, i) => ({ number: i + 2, values }) as SheetRow),
  { products: [], families: [], units, warehouses: [], taxRates: [] },
  { pricesIncludeVat: false, updateExisting: true },
);

describe('planProductImport: unidades', () => {
  it('una unidad estándar que falta se crea una sola vez', () => {
    const rows = plan([
      { code: 'N1', name: 'Uno', p1: '1', saleUnit: 'UND', purchaseUnit: 'UND' },
      { code: 'N2', name: 'Dos', p1: '1', saleUnit: 'und' },
    ]);
    expect(rows.map(r => r.status)).toEqual(['new', 'new']);
    expect(rows[0].data!['saleUnitName']).toBe('Unidad');
    expect(unitsToCreate(rows).map(u => u.code)).toEqual(['UND']);
  });

  it('si ya existe activa, no se crea', () => {
    const rows = plan([{ code: 'N1', name: 'Uno', p1: '1', saleUnit: 'UND' }],
      [{ id: 'UND', code: 'UND', name: 'Mi unidad', isActive: true }]);
    expect(rows[0].data!['saleUnitName']).toBe('Mi unidad');
    expect(unitsToCreate(rows)).toEqual([]);
  });

  it('inactiva o desconocida: rechaza la fila y avisa una vez', () => {
    const rows = plan([
      { code: 'N1', name: 'Uno', p1: '1', saleUnit: 'UND', purchaseUnit: 'UND' },
      { code: 'N2', name: 'Dos', p1: '1', saleUnit: 'XYZ', purchaseUnit: 'XYZ' },
    ], [{ id: 'UND', code: 'UND', name: 'Unidad', isActive: false }]);
    expect(rows.map(r => r.status)).toEqual(['error', 'error']);
    expect(rows[0].errors.length).toBe(1);
    expect(rows[0].errors[0]).toContain('inactiva');
    expect(rows[1].errors.length).toBe(1);
    expect(unitsToCreate(rows)).toEqual([]);
  });
});
