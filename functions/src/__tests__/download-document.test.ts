import { DOCUMENT_TYPES, resolveStoragePath } from '../utils/download-document';

describe('downloadDocument: rutas de Storage', () => {
  it('acepta la guía de remisión', () => {
    expect(DOCUMENT_TYPES).toContain('waybill');
  });

  it('la guía usa gr-{id}.pdf y gr-{id}-signed.xml', () => {
    expect(resolveStoragePath('waybill', 'W1', 'C1', 'pdf')).toBe('companies/C1/pdf/gr-W1.pdf');
    expect(resolveStoragePath('waybill', 'W1', 'C1', 'xml')).toBe('companies/C1/xml/gr-W1-signed.xml');
  });

  it('no cambia las rutas de los demás tipos', () => {
    expect(resolveStoragePath('debitNote', 'D1', 'C1', 'pdf')).toBe('companies/C1/pdf/dn-D1.pdf');
    expect(resolveStoragePath('invoice', 'I1', 'C1', 'xml')).toBe('companies/C1/xml/I1-signed.xml');
  });
});
