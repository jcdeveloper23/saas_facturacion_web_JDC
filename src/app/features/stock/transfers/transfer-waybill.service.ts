import { Injectable, inject } from '@angular/core';
import { getDoc, getDocs, limit, query } from '@angular/fire/firestore';

import { InventoryDb } from '../shared/inventory-db.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { WaybillDraft, blankDraft } from '../waybills/waybill-draft';
import { WaybillItem, WaybillRecipient, blankRecipient } from '../waybills/waybill.model';
import { WaybillPoint, WaybillsService, pointKeyOf } from '../waybills/waybills.service';
import { StockTransferDoc, TransferError, TransferWarehouse, warehouseAddress } from './stock-transfer.model';
import { TransfersService } from './transfers.service';

export const TRANSFER_WAYBILL_REASON = 'Traspaso entre bodegas';

/**
 * La guía de remisión de un traspaso, prellenada (`transfer_waybill.dart`):
 * sale del almacén de origen, el destinatario es la propia empresa (su RUC)
 * en la dirección del almacén de destino, motivo «Traspaso entre bodegas» y
 * los artículos. El transportista y la placa se completan en la guía.
 */
export function waybillFromTransfer(input: {
  t: StockTransferDoc;
  origin?: TransferWarehouse;
  destination?: TransferWarehouse;
  sri: any;
  point?: WaybillPoint;
  codEstabDestino: string;
}): WaybillDraft {
  const { t, origin, destination, sri, point, codEstabDestino } = input;
  const ruc = String(sri?.ruc ?? '');
  const items: WaybillItem[] = t.lines.map(l => ({
    codigoInterno: l.sku.length > 25 ? l.sku.substring(0, 25) : l.sku,
    codigoAdicional: '',
    descripcion: l.name,
    cantidad: l.qty,
    productId: l.productId,
  }));
  const recipient: WaybillRecipient = {
    ...blankRecipient(),
    identificacionDestinatario: ruc,
    tipoIdentificacionDestinatario: ruc.length === 13 ? '04' : '05',
    razonSocialDestinatario: String(sri?.businessName ?? ''),
    dirDestinatario: warehouseAddress(destination),
    motivoTraslado: TRANSFER_WAYBILL_REASON,
    codEstabDestino,
    items,
  };
  return {
    ...blankDraft(),
    establishment: point?.establishment ?? String(sri?.establishment ?? '001'),
    emissionPoint: point?.emissionPoint ?? String(sri?.emissionPoint ?? '001'),
    dirPartida: warehouseAddress(origin) || point?.address || '',
    notes: `Traspaso ${t.number}`,
    recipients: [recipient],
  };
}

/** «Generar guía de remisión»: crea el borrador y lo enlaza al traspaso (`waybillId`). */
@Injectable({ providedIn: 'root' })
export class TransferWaybillService {
  private db = inject(InventoryDb);
  private access = inject(InventoryAccessService);
  private waybills = inject(WaybillsService);
  private transfers = inject(TransfersService);

  /** Devuelve el id de la guía (la que ya tenía o la nueva). */
  async generate(t: StockTransferDoc): Promise<{ id: string; created: boolean }> {
    if (t.waybillId) return { id: t.waybillId, created: false };
    if (!this.access.canManageWaybills()) throw new TransferError('Tu rol no hace guías de remisión.');
    // Enlaza la guía al traspaso (`waybillId`): es parte de crear el traspaso.
    if (!this.access.canCreateStock()) {
      throw new TransferError('Tu rol no tiene permiso para generar la guía de un traspaso (Inventario › Crear).');
    }
    const [whs, company, points, def, estCodes] = await Promise.all([
      this.transfers.warehouses(),
      getDoc(this.db.company()),
      this.waybills.emissionPoints(),
      this.waybills.defaultPoint(),
      this.establishmentCodes(),
    ]);
    const destination = whs.find(w => w.code === t.destinationCode);
    const draft = waybillFromTransfer({
      t,
      origin: whs.find(w => w.code === t.originCode),
      destination,
      sri: (company.data() as any)?.sri ?? {},
      point: points.find(p => pointKeyOf(p) === def) ?? points[0],
      // El SRI pide el código de 3 dígitos de un establecimiento: solo si el
      // almacén de destino se llama igual que uno de ellos.
      codEstabDestino: /^\d{3}$/.test(t.destinationCode) && estCodes.has(t.destinationCode) ? t.destinationCode : '',
    });
    const id = await this.waybills.saveDraft(draft, null);
    await this.transfers.linkWaybill(t.id, id);
    return { id, created: true };
  }

  private async establishmentCodes(): Promise<Set<string>> {
    const snap = await getDocs(query(this.db.col('establishments'), limit(50)));
    return new Set(snap.docs.map(d => String((d.data() as any).code ?? d.id).padStart(3, '0')));
  }
}
