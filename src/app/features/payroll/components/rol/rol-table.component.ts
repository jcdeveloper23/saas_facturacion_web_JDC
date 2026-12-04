import { Component, EventEmitter, Input, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { money } from '../../models/payroll.models';
import { ROL_COLUMNS, RolColumn } from './rol-columns';
import { RolRow, RowEdits } from './rol-row.logic';
import { DragScrollDirective } from '../drag-scroll.directive';

/**
 * La tabla ancha del Rol Pago: desplazamiento horizontal, primera columna
 * fija (position: sticky) y celdas ✎ editables solo en borrador. Edita el
 * objeto `edits` (por employeeId) que le pasan.
 */
@Component({
  selector: 'app-payroll-rol-table',
  standalone: true,
  imports: [DragScrollDirective, FormsModule],
  styles: [`
    .rol-scroll { overflow: auto; max-height: 60vh; scrollbar-gutter: stable; }
    .rol-table { font-size: .8rem; white-space: nowrap; border-collapse: separate; border-spacing: 0; }
    .rol-table th, .rol-table td { padding: .25rem .4rem; border-bottom: 1px solid var(--cui-border-color, #dee2e6); }
    .rol-table thead th { position: sticky; top: 0; z-index: 2; background: var(--cui-tertiary-bg, #f8f9fa); }
    .rol-table .sticky-col { position: sticky; left: 0; z-index: 1; background: var(--cui-body-bg, #fff); min-width: 200px; }
    .rol-table thead th.sticky-col { z-index: 3; background: var(--cui-tertiary-bg, #f8f9fa); }
    .rol-table tr.selected td { background: var(--cui-primary-bg-subtle, #e7f1ff); }
    .rol-table tfoot td { font-weight: 600; background: var(--cui-tertiary-bg, #f8f9fa); position: sticky; bottom: 0; }
    .rol-table input { width: 5.5rem; padding: .1rem .3rem; font-size: .8rem; text-align: right; }
    .rol-table input.dirty { border-color: var(--cui-warning, #f9b115); background: var(--cui-warning-bg-subtle, #fff8e1); }
    .edit-col { color: var(--cui-primary, #321fdb); }
  `],
  template: `
<div class="rol-scroll border rounded" appDragScroll>
  <table class="rol-table">
    <thead>
      <tr>
        <th class="sticky-col">Colaborador</th>
        @for (c of columns; track c.label) { <th class="text-end" [class.edit-col]="editable && c.edit">{{ c.label }}{{ editable && c.edit ? ' ✎' : '' }}</th> }
      </tr>
    </thead>
    <tbody>
      @for (r of rows; track r.slip.id) {
        <tr [class.selected]="r.slip.employeeId === selectedId" (click)="select.emit(r.slip.employeeId)" role="button">
          <td class="sticky-col">{{ r.slip.employee.name }}
            @if (dirty(r)) { <span class="text-warning" title="Con cambios sin guardar">●</span> }
          </td>
          @for (c of columns; track c.label) {
            <td class="text-end font-monospace">
              @if (editable && c.edit) {
                <input class="form-control form-control-sm d-inline-block" [class.dirty]="isDirty(r, c)"
                       [(ngModel)]="edits[r.slip.employeeId][c.edit]" (click)="$event.stopPropagation()" />
              } @else {
                {{ show(r, c) }}
              }
            </td>
          }
        </tr>
      }
    </tbody>
    <tfoot>
      <tr>
        <td class="sticky-col">Total · {{ rows.length }}</td>
        @for (c of columns; track c.label) { <td class="text-end font-monospace">{{ c.calc ? money(total(c.calc)) : '' }}</td> }
      </tr>
    </tfoot>
  </table>
</div>`,
})
export class RolTableComponent {
  @Input({ required: true }) rows: RolRow[] = [];
  @Input({ required: true }) edits: Record<string, RowEdits> = {};
  @Input() editable = false;
  @Input() selectedId = '';
  @Output() select = new EventEmitter<string>();

  readonly columns = ROL_COLUMNS;
  readonly money = money;

  show(r: RolRow, c: RolColumn): string {
    if (c.hours) return c.edit === 'days' ? String(r.slip.workedDays) : r.original[c.edit!];
    return money(r.calc[c.calc!] ?? 0);
  }

  isDirty(r: RolRow, c: RolColumn): boolean {
    return String(this.edits[r.slip.employeeId]?.[c.edit!] ?? '').trim() !== r.original[c.edit!];
  }

  dirty(r: RolRow): boolean { return this.editable && this.columns.some((c) => c.edit && this.isDirty(r, c)); }

  total(key: string): number { return this.rows.reduce((s, r) => s + Number(r.calc[key] ?? 0), 0); }
}
