import { Component, computed, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CardModule, TableModule } from '@coreui/angular';

import { parsePriceTiers } from '../models/price-list';
import { kardexNum } from '../kardex/kardex-entry';

/**
 * «Precio por unidad de venta» de Migo (unit_prices_card.dart): cada lista por
 * unidad de venta, con IVA y, si la compra va en otra unidad, por unidad de
 * compra (precio × factor). Más el último costo de compra y el promedio.
 */
@Component({
  selector: 'app-unit-prices-card',
  standalone: true,
  imports: [CommonModule, CardModule, TableModule],
  template: `
<c-card class="border-0 shadow-sm">
  <c-card-header class="bg-transparent fw-semibold small">Precios por unidad</c-card-header>
  <c-card-body>
    <p class="small text-muted mb-2">{{ view().note }}</p>
    <table cTable small class="mb-2" style="font-size:.82rem">
      <thead><tr>
        <th>Lista</th><th class="text-end">Por {{ view().sale }}</th><th class="text-end">+ IVA</th>
        @if (view().withPurchase) { <th class="text-end">Por {{ view().purchase }}</th> }
      </tr></thead>
      <tbody>
        @for (l of view().rows; track l.list) {
          <tr>
            <td>Precio {{ l.list }}</td>
            <td class="text-end">{{ l.price | number:'1.2-4' }}</td>
            <td class="text-end">{{ l.withTax | number:'1.2-2' }}</td>
            @if (view().withPurchase) { <td class="text-end">{{ l.perPurchase | number:'1.2-2' }}</td> }
          </tr>
        }
      </tbody>
    </table>
    <div class="small d-flex flex-wrap gap-3 border-top pt-2">
      <span>Último costo de compra: {{ view().cost | number:'1.2-4' }}</span>
      <span>Costo promedio: {{ view().avg | number:'1.2-4' }}</span>
    </div>
  </c-card-body>
</c-card>
  `,
})
export class UnitPricesCardComponent {
  /** El documento crudo del artículo. */
  readonly product = input<Record<string, any>>({});

  readonly view = computed(() => {
    const p = this.product();
    const tax = kardexNum(p['taxRate']);
    const f = kardexNum(p['purchaseUnitFactor']);
    const factor = f > 0 ? f : 1;
    const sale = String(p['saleUnitName'] ?? '').trim() || 'Unidad';
    const purchase = String(p['purchaseUnitName'] ?? '').trim();
    const withPurchase = !!purchase && factor !== 1;
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const fmtFactor = factor === Math.round(factor) ? factor.toFixed(0) : factor.toFixed(2);
    return {
      sale, purchase, withPurchase,
      note: withPurchase ? `1 ${purchase} = ${fmtFactor} ${sale}` : `Se compra y se vende por ${sale}`,
      rows: parsePriceTiers(p['prices'], kardexNum(p['salePrice'])).map(t => ({
        list: t.list,
        price: t.price,
        withTax: r2(t.price * (1 + tax / 100)),
        perPurchase: r2(t.price * factor),
      })),
      cost: kardexNum(p['costPrice']),
      avg: kardexNum(p['averageCost']),
    };
  });
}
