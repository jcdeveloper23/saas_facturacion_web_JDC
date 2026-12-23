/**
 * waybill-logic.test.ts — validación de la guía de remisión (2026-12-23).
 * Los documentos tienen la forma que guarda Conectate (waybill_draft.dart).
 */

import {
  canIssueWaybill,
  ecuadorDayKey,
  ecuadorYear,
  isWaybillAuthorizedWithoutRide,
  isWaybillReadyToEmit,
  waybillCounterKey,
  waybillFullNumber,
  waybillPlanProblem,
  waybillProblem,
  waybillRecipientEmails,
} from '../waybills/waybill-logic';

const today = new Date('2026-12-23T15:00:00Z');

function draft(): Record<string, any> {
  return {
    seriesEstablishment: '001',
    seriesEmissionPoint: '001',
    dirPartida: 'Bodega norte',
    razonSocialTransportista: 'TRANSPORTES INVENTADOS',
    tipoIdentificacionTransportista: '04',
    rucTransportista: '1790000000001',
    placa: 'PBC1234',
    fechaIniTransporte: new Date('2026-12-23T17:00:00Z'),
    fechaFinTransporte: new Date('2026-12-24T17:00:00Z'),
    status: 'draft',
    destinatarios: [{
      identificacionDestinatario: '1700000000',
      tipoIdentificacionDestinatario: '05',
      razonSocialDestinatario: 'CLIENTE',
      dirDestinatario: 'Quito',
      emailDestinatario: 'Cliente@Ejemplo.com',
      motivoTraslado: 'Venta',
      codDocSustento: '01',
      numDocSustento: '001-001-000000001',
      numAutDocSustento: '1'.repeat(49),
      fechaEmisionDocSustento: new Date('2026-12-22T17:00:00Z'),
      detalles: [{ descripcion: 'Cemento', cantidad: 3 }],
    }],
  };
}

describe('waybillProblem', () => {
  it('un borrador completo pasa', () => {
    expect(waybillProblem(draft(), today)).toBeNull();
  });

  it('inicio del transporte antes de la emisión: error 82 del SRI', () => {
    const d = draft();
    d['fechaIniTransporte'] = new Date('2026-12-22T17:00:00Z');
    expect(waybillProblem(d, today)).toMatch(/inicio del transporte/);
    // Sin fecha de emisión (revalidación del trigger) no se compara.
    expect(waybillProblem(d)).toBeNull();
  });

  it('fin antes del inicio', () => {
    const d = draft();
    d['fechaFinTransporte'] = new Date('2026-12-22T17:00:00Z');
    d['fechaIniTransporte'] = new Date('2026-12-23T17:00:00Z');
    expect(waybillProblem(d, today)).toMatch(/fin del transporte/);
  });

  it('identificación del transportista: máximo 13 (XSD), RUC de 13 dígitos', () => {
    const d = draft();
    d['tipoIdentificacionTransportista'] = '06';
    d['rucTransportista'] = 'P'.repeat(14);
    expect(waybillProblem(d, today)).toMatch(/13 caracteres/);
    d['tipoIdentificacionTransportista'] = '04';
    d['rucTransportista'] = '123';
    expect(waybillProblem(d, today)).toMatch(/RUC del transportista/);
  });

  it('el destinatario necesita identificación, aun con pasaporte', () => {
    const d = draft();
    d['destinatarios'][0]['tipoIdentificacionDestinatario'] = '06';
    d['destinatarios'][0]['identificacionDestinatario'] = '';
    expect(waybillProblem(d, today)).toMatch(/identificación de «CLIENTE»/);
  });

  it('sustento: número, autorización y fecha', () => {
    const d = draft();
    d['destinatarios'][0]['numDocSustento'] = '1-1-1';
    expect(waybillProblem(d, today)).toMatch(/001-001-000000001/);
    d['destinatarios'][0]['numDocSustento'] = '001-001-000000001';
    d['destinatarios'][0]['numAutDocSustento'] = '123';
    expect(waybillProblem(d, today)).toMatch(/autorización/);
  });

  it('artículos: descripción, cantidad > 0, códigos de hasta 25', () => {
    const d = draft();
    d['destinatarios'][0]['detalles'] = [];
    expect(waybillProblem(d, today)).toMatch(/al menos un artículo/);
    d['destinatarios'][0]['detalles'] = [{ descripcion: 'X', cantidad: 0 }];
    expect(waybillProblem(d, today)).toMatch(/mayor que cero/);
    d['destinatarios'][0]['detalles'] = [{ descripcion: 'X', cantidad: 1, codigoInterno: 'C'.repeat(26) }];
    expect(waybillProblem(d, today)).toMatch(/25 caracteres/);
  });

  it('sin destinatarios, sin placa, sin punto', () => {
    expect(waybillProblem({ ...draft(), destinatarios: [] }, today)).toMatch(/destinatario/);
    expect(waybillProblem({ ...draft(), placa: '' }, today)).toMatch(/placa/);
    expect(waybillProblem({ ...draft(), seriesEmissionPoint: '1' }, today)).toMatch(/punto de emisión/);
  });

  it('lee Timestamps de Firestore (toDate)', () => {
    const d = draft();
    const ts = (x: Date) => ({ toDate: () => x });
    d['fechaIniTransporte'] = ts(d['fechaIniTransporte']);
    d['fechaFinTransporte'] = ts(d['fechaFinTransporte']);
    expect(waybillProblem(d, today)).toBeNull();
  });
});

describe('numeración y fechas', () => {
  it('clave del contador y número completo', () => {
    expect(waybillCounterKey('001', '002', 2026)).toBe('001_002_2026');
    expect(waybillFullNumber('001', '002', 7)).toBe('001-002-000000007');
  });

  it('el año y el día son los de Ecuador', () => {
    const nochevieja = new Date('2027-01-01T03:00:00Z'); // 22:00 del 31/12 en Ecuador
    expect(ecuadorYear(nochevieja)).toBe(2026);
    expect(ecuadorDayKey(nochevieja)).toBe(20261231);
  });
});

describe('roles, plan y estados', () => {
  it('emiten admin, contador, vendedor y super_admin', () => {
    expect(canIssueWaybill('admin')).toBe(true);
    expect(canIssueWaybill('accountant')).toBe(true);
    expect(canIssueWaybill('seller')).toBe(true);
    expect(canIssueWaybill('super_admin')).toBe(true);
    expect(canIssueWaybill('cashier')).toBe(false);
    expect(canIssueWaybill(undefined)).toBe(false);
  });

  it('remissionsPerMonth: -1 ilimitado, 0 no incluido, >0 tope; sin planLimits se permite', () => {
    expect(waybillPlanProblem(undefined, {})).toBeNull();
    expect(waybillPlanProblem({ sri: {} }, {})).toBeNull();
    expect(waybillPlanProblem({ sri: { remissionsPerMonth: -1 } }, { remissionsEmitted: 999 })).toBeNull();
    expect(waybillPlanProblem({ sri: { remissionsPerMonth: 0 } }, {})).toMatch(/no incluye/);
    expect(waybillPlanProblem({ sri: { remissionsPerMonth: 5 } }, { remissionsEmitted: 4 })).toBeNull();
    expect(waybillPlanProblem({ sri: { remissionsPerMonth: 5 } }, { remissionsEmitted: 5 })).toMatch(/5\/5/);
    expect(waybillPlanProblem({ sri: { remissionsPerMonth: -1, totalSriDocsPerMonth: 10 } }, { totalSriDocsEmitted: 10 }))
      .toMatch(/comprobantes/);
  });

  it('listo para el SRI: emitida, no anulada, sin sriStatus', () => {
    expect(isWaybillReadyToEmit({ status: 'issued' })).toBe(true);
    expect(isWaybillReadyToEmit({ status: 'draft' })).toBe(false);
    expect(isWaybillReadyToEmit({ status: 'issued', sriStatus: 'pending' })).toBe(false);
    expect(isWaybillReadyToEmit({ status: 'issued', isVoid: true })).toBe(false);
  });

  it('RIDE pendiente: autorizada, sin pdfUrl y sin reclamar', () => {
    expect(isWaybillAuthorizedWithoutRide({ status: 'issued', sriStatus: 'authorized' })).toBe(true);
    expect(isWaybillAuthorizedWithoutRide({ status: 'issued', sriStatus: 'authorized', pdfUrl: 'x' })).toBe(false);
    expect(isWaybillAuthorizedWithoutRide({ status: 'issued', sriStatus: 'authorized', rideStartedAt: 1 })).toBe(false);
  });

  it('correos: sin repetir, en minúsculas, varios por destinatario', () => {
    const d = draft();
    d['destinatarios'].push({ emailDestinatario: 'cliente@ejemplo.com; otro@ejemplo.com, malo' });
    expect(waybillRecipientEmails(d)).toEqual(['cliente@ejemplo.com', 'otro@ejemplo.com']);
  });
});
