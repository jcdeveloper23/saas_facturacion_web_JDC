/**
 * waybill-ride.test.ts — RIDE de la guía de remisión (2026-12-23). Datos inventados.
 */
import { writeFileSync } from 'fs';
import { buildWaybillPdf, WaybillPdfData } from '../waybills/generate-waybill-pdf';

const data: WaybillPdfData = {
  fullNumber: '001-001-000000001',
  date: new Date('2026-12-23T17:00:00Z'),
  accessKey: '2312202606179000000000110010010000000011234567811',
  authorizationNumber: '2312202606179000000000110010010000000011234567811',
  authorizedAt: new Date('2026-12-23T17:01:00Z'),
  ambiente: 'PRUEBAS',
  dirPartida: 'Bodega norte, Quito',
  carrierName: 'TRANSPORTES INVENTADOS',
  carrierIdType: '04',
  carrierId: '1790000000001',
  placa: 'PBC1234',
  fechaIniTransporte: new Date('2026-12-23T17:00:00Z'),
  fechaFinTransporte: new Date('2026-12-24T17:00:00Z'),
  recipients: [{
    identificacion: '1700000000', razonSocial: 'CLIENTE INVENTADO', direccion: 'Guayaquil', motivoTraslado: 'Venta',
    sustento: { codDoc: '01', numero: '001-001-000000123', autorizacion: '1'.repeat(49), fecha: new Date('2026-12-22T17:00:00Z') },
    items: [{ codigoInterno: 'SKU-1', descripcion: 'Cemento', cantidad: 10 }],
  }],
  additionalInfo: [{ nombre: 'RUC Proveedor', valor: '0190434990001' }],
};
const issuer = { razonSocial: 'EMPRESA INVENTADA S.A.', ruc: '1790000000001', direccionMatriz: 'Calle Falsa 123', obligadoContabilidad: 'SI', leyendaRimpe: 'CONTRIBUYENTE RÉGIMEN RIMPE' };

describe('RIDE de la guía de remisión', () => {
  it('genera un PDF', async () => {
    const pdf = await buildWaybillPdf({ data, issuer });
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    if (process.env.RIDE_SAMPLE) writeFileSync(process.env.RIDE_SAMPLE, pdf);
  });
  it('varios destinatarios con muchas líneas largas saltan de página', async () => {
    const items = Array.from({ length: 60 }, (_, i) => ({ descripcion: `Artículo ${i} `.repeat(15), cantidad: i + 1 }));
    const recipients = [0, 1, 2].map((i) => ({ ...data.recipients[0], razonSocial: `CLIENTE ${i}`, items }));
    const pdf = await buildWaybillPdf({ data: { ...data, recipients }, issuer });
    expect(pdf.length).toBeGreaterThan(5000);
  });
});
