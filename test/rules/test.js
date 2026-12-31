// Pruebas de firestore.rules de FacturaEc contra el emulador.
// Ver test/rules/README.md para correrlas.
const { req, token, str, list, seed, create, patch, del, commitDocs, expectStatus, report, S } = require('./lib');

const bool = v => ({ booleanValue: v });
const num = v => ({ doubleValue: v });

(async () => {
  // ── datos ────────────────────────────────────────────────────────────────
  await seed('companies', 'c1', {
    name: str('Empresa uno'),
    channelId: str('conecta-app'),
    sri: { mapValue: { fields: {
      environment: str('testing'),
      certificatePath: str('companies/c1/certificates/signing.p12'),
      certificateThumbprint: str('AA:BB'),
    } } },
  });
  await seed('channels', 'conecta-app', { status: str('active') });
  await seed('channels', 'mi-buseta', { status: str('active') });
  await seed('companies/c1/establishments', '001', { code: str('001'), name: str('Matriz') });
  await seed('companies/c1/company-users', 'caja2', { platformRole: str('cashier'), emissionPoints: list(['002-001']) });
  await seed('companies/c1/company-users', 'vende2', { platformRole: str('seller'), emissionPoints: list(['002-001']) });
  await seed('companies/c1/company-users', 'libre', { platformRole: str('seller') });
  await seed('companies/c1/invoices', 'f001', {
    seriesEstablishment: str('001'), status: str('issued'), isPaid: bool(false), total: num(10) });
  await seed('companies/c1/invoices', 'anulada', { seriesEstablishment: str('001'), status: str('cancelled'), total: num(10) });
  await seed('companies/c1/retentions', 'autorizada', {
    seriesEstablishment: str('001'), status: str('issued'), sriStatus: str('authorized'), total: num(5) });
  await seed('companies/c1/stock-movements', 'm1', { qty: num(3) });
  await seed('companies/c1/configuration', 'sri', { razonSocial: str('EMPRESA UNO') });

  const admin     = token({ uid: 'adm', role: 'admin', companyId: 'c1' });
  const seller    = token({ uid: 'libre', role: 'seller', companyId: 'c1' });
  const cashier   = token({ uid: 'k1', role: 'cashier', companyId: 'c1' });
  const caja2     = token({ uid: 'caja2', role: 'cashier', companyId: 'c1' });
  const vende2    = token({ uid: 'vende2', role: 'seller', companyId: 'c1' });
  const sinPerfil = token({ uid: 'fantasma', role: 'seller', companyId: 'c1' });
  const conta     = token({ uid: 't1', role: 'accountant', companyId: 'c1' });
  const ajeno     = token({ uid: 'x1', role: 'admin', companyId: 'c2' });
  const superAdm  = token({ uid: 'sa', role: 'super_admin' });
  const canal     = token({ uid: 'ca', role: 'channel_admin', channelId: 'conecta-app' });
  const otroCanal = token({ uid: 'cb', role: 'channel_admin', channelId: 'mi-buseta' });

  const est = code => ({ code: str(code), name: str('Sucursal'), address: str('Av. Solano'), isActive: bool(true) });
  const inv = estab => ({ seriesEstablishment: str(estab), seriesEmissionPoint: str('001'), status: str('draft'), total: num(10) });
  const fiscal = estab => ({ seriesEstablishment: str(estab), seriesEmissionPoint: str('001'), status: str('draft'), companyId: str('c1') });

  // ── establecimientos ─────────────────────────────────────────────────────
  await expectStatus('admin crea la sucursal 002',
    await create('companies/c1/establishments', '002', admin, est('002')), S.OK);
  await expectStatus('seller NO crea establecimientos',
    await create('companies/c1/establishments', '003', seller, est('003')), S.DENIED);
  await expectStatus('cashier NO crea establecimientos',
    await create('companies/c1/establishments', '004', cashier, est('004')), S.DENIED);
  await expectStatus('el admin de otra empresa no crea en esta',
    await create('companies/c1/establishments', '005', ajeno, est('005')), S.DENIED);
  await expectStatus('el id tiene que ser el código',
    await create('companies/c1/establishments', '006', admin, est('007')), S.DENIED);
  await expectStatus('el código 000 no existe en el SRI',
    await create('companies/c1/establishments', '000', admin, est('000')), S.DENIED);
  await expectStatus('nadie borra un establecimiento, ni el admin',
    await del('companies/c1/establishments/001', admin), S.DENIED);
  await expectStatus('el contador los lee',
    await req('companies/c1/establishments/001', conta), S.OK);
  await expectStatus('otra empresa no los lee',
    await req('companies/c1/establishments/001', ajeno), S.DENIED);
  await expectStatus('el super admin crea la sucursal de cualquier empresa',
    await create('companies/c1/establishments', '010', superAdm, est('010')), S.OK);
  await expectStatus('el admin del canal de la empresa la crea',
    await create('companies/c1/establishments', '011', canal, est('011')), S.OK);
  await expectStatus('el admin de OTRO canal no la crea',
    await create('companies/c1/establishments', '012', otroCanal, est('012')), S.DENIED);
  await expectStatus('el admin de otro canal no los lee',
    await req('companies/c1/establishments/001', otroCanal), S.DENIED);
  await expectStatus('el super admin, la lista entera',
    await req('companies/c1/establishments', superAdm), S.OK);

  // ── punto de emisión de cada usuario (company-users.emissionPoints) ──────
  await expectStatus('cajero de la 002 factura desde la 002',
    await create('companies/c1/invoices', 'a1', caja2, inv('002')), S.OK);
  await expectStatus('cajero de la 002 NO factura desde la matriz 001',
    await create('companies/c1/invoices', 'a2', caja2, inv('001')), S.DENIED);
  await expectStatus('cajero del punto 002-001 NO factura desde el 002-002 (mismo establecimiento)',
    await create('companies/c1/invoices', 'a2b', caja2, { ...inv('002'), seriesEmissionPoint: str('002') }), S.DENIED);
  await expectStatus('cajero con punto asignado NO factura sin serie',
    await create('companies/c1/invoices', 'a2c', caja2, { status: str('draft'), total: num(10) }), S.DENIED);
  await expectStatus('seller SIN puntos asignados factura desde cualquiera',
    await create('companies/c1/invoices', 'a3', seller, inv('001')), S.OK);
  await expectStatus('usuario sin perfil de empresa (legado) factura desde cualquiera',
    await create('companies/c1/invoices', 'a4', sinPerfil, inv('001')), S.OK);
  await expectStatus('el admin factura desde cualquiera',
    await create('companies/c1/invoices', 'a5', admin, inv('003')), S.OK);
  await expectStatus('cajero de la 002 SÍ cobra una factura de la 001 (solo pago)',
    await patch('companies/c1/invoices/f001', caja2, { isPaid: bool(true), status: str('paid') }), S.OK);
  await expectStatus('cajero de la 002 NO edita una factura de la 001',
    await patch('companies/c1/invoices/f001', caja2, { total: num(99) }), S.DENIED);
  await expectStatus('seller de la 002 NO crea una retención de la 001',
    await create('companies/c1/retentions', 'r1', vende2, fiscal('001')), S.DENIED);
  await expectStatus('seller de la 002 sí crea una retención de la 002',
    await create('companies/c1/retentions', 'r2', vende2, fiscal('002')), S.OK);
  await expectStatus('seller de la 002 NO crea una nota de débito de la 001',
    await create('companies/c1/debitNotes', 'd1', vende2, fiscal('001')), S.DENIED);

  // ── protecciones que la regla por defecto anulaba ────────────────────────
  // Hasta el 2026-09-22 la regla por defecto las re-abría a seller y cashier.
  await expectStatus('cajero NO edita una factura anulada',
    await patch('companies/c1/invoices/anulada', cashier, { total: num(999) }), S.DENIED);
  await expectStatus('cajero NO anula (void) una factura: solo el admin',
    await patch('companies/c1/invoices/f001', cashier, { status: str('void') }), S.DENIED);
  await expectStatus('seller NO cambia el total de una retención autorizada por el SRI',
    await patch('companies/c1/retentions/autorizada', seller, { total: num(1) }), S.DENIED);
  await expectStatus('seller NO edita el kardex (inmutable)',
    await patch('companies/c1/stock-movements/m1', seller, { qty: num(300) }), S.DENIED);
  await expectStatus('cajero NO reescribe la configuración SRI',
    await patch('companies/c1/configuration/sri', cashier, { razonSocial: str('OTRA') }), S.DENIED);
  await expectStatus('seller NO crea almacenes',
    await create('companies/c1/warehouses', 'w1', seller, { name: str('Bodega') }), S.DENIED);
  await expectStatus('el admin sí reescribe la configuración SRI',
    await patch('companies/c1/configuration/sri', admin, { razonSocial: str('EMPRESA UNO S.A.') }), S.OK);

  // ── lo que la regla por defecto ya no da, pero las propias sí ────────────
  const lector = token({ uid: 'ro', role: 'read_only', companyId: 'c1' });
  await expectStatus('el contador cobra una factura (solo pago)',
    await patch('companies/c1/invoices/f001', conta, { isPaid: bool(true), status: str('paid') }), S.OK);
  await expectStatus('el contador NO edita el total de una factura',
    await patch('companies/c1/invoices/f001', conta, { total: num(1) }), S.DENIED);
  await expectStatus('el admin sí anula una factura',
    await patch('companies/c1/invoices/f001', admin, { status: str('void'), isVoid: bool(true) }), S.OK);
  await expectStatus('solo lectura lee facturas',
    await req('companies/c1/invoices/f001', lector), S.OK);
  await expectStatus('solo lectura NO crea facturas',
    await create('companies/c1/invoices', 'ro1', lector, inv('001')), S.DENIED);
  await expectStatus('seller lee almacenes',
    await req('companies/c1/warehouses', seller), S.OK);
  await expectStatus('seller lee el kardex',
    await req('companies/c1/stock-movements/m1', seller), S.OK);
  await expectStatus('otra empresa no lee el kardex',
    await req('companies/c1/stock-movements/m1', ajeno), S.DENIED);
  await expectStatus('una colección sin regla propia sigue abierta a quien escribe',
    await create('companies/c1/notas-libres', 'n1', seller, { texto: str('hola') }), S.OK);

  // Retenciones y notas de débito: se leen con su propia regla
  // (canReadFiscalDoc), que deja fuera al cajero y a solo lectura. Antes la
  // regla por defecto les daba lectura a todos los de la empresa.
  await expectStatus('el contador lee retenciones',
    await req('companies/c1/retentions/autorizada', conta), S.OK);
  await expectStatus('el cajero ya NO lee retenciones',
    await req('companies/c1/retentions/autorizada', cashier), S.DENIED);
  await expectStatus('solo lectura ya NO lee retenciones',
    await req('companies/c1/retentions/autorizada', lector), S.DENIED);

  // ── ajustes de la auditoría del uso real en el front (2026-09-22) ─────────
  await seed('companies/c1/invoices', 'anulada2', { seriesEstablishment: str('001'), status: str('void'), total: num(10) });
  await seed('companies/c1/purchases', 'p1', { status: str('received'), isPaid: bool(false), updatedBy: str('adm') });
  const emitida = { seriesEstablishment: str('001'), status: str('issued') };
  await expectStatus('el admin emite una retención directo, sin companyId (como el formulario)',
    await create('companies/c1/retentions', 'r3', admin, emitida), S.OK);
  await expectStatus('el admin crea una nota de débito en borrador sin companyId',
    await create('companies/c1/debitNotes', 'd2', admin, { seriesEstablishment: str('001'), status: str('draft') }), S.OK);
  await expectStatus('una retención con el companyId de otra empresa, no',
    await create('companies/c1/retentions', 'r4', admin, { ...emitida, companyId: str('c2') }), S.DENIED);
  await expectStatus('una retención nace en borrador o emitida, no autorizada',
    await create('companies/c1/retentions', 'r5', admin, { seriesEstablishment: str('001'), status: str('authorized') }), S.DENIED);
  await expectStatus('seller marca pagada una compra recibida (con updatedBy)',
    await patch('companies/c1/purchases/p1', seller, { isPaid: bool(true), status: str('paid'), updatedBy: str('libre') }), S.OK);
  // ── compras (2026-10-02): quién las escribe y qué se puede tocar ─────────
  await seed('companies/c1/purchases', 'pBorr', { status: str('draft'), total: num(10) });
  await seed('companies/c1/purchases', 'pEnv', { status: str('sent'), total: num(10) });
  await seed('companies/c1/purchases', 'pRec', { status: str('received'), isPaid: bool(false), total: num(10) });
  await seed('companies/c1/purchases', 'pPag', { status: str('paid'), isPaid: bool(true), total: num(10) });
  await seed('companies/c1/purchases', 'pCan', { status: str('cancelled'), total: num(10) });
  const compra = { status: str('draft'), total: num(10) };
  await expectStatus('el contador registra una compra',
    await create('companies/c1/purchases', 'pc1', conta, compra), S.OK);
  await expectStatus('el contador numera sus compras (counters/purchases)',
    await create('companies/c1/counters', 'purchases', conta, { C_2026: num(1) }), S.OK);
  await expectStatus('el contador NO toca el contador de facturas',
    await create('companies/c1/counters', 'invoices', conta, { x: num(1) }), S.DENIED);
  await expectStatus('el cajero NO registra compras',
    await create('companies/c1/purchases', 'pc2', cashier, compra), S.DENIED);
  await expectStatus('solo lectura NO registra compras',
    await create('companies/c1/purchases', 'pc3', lector, compra), S.DENIED);
  await expectStatus('la web crea la compra con stockProcessed: false',
    await create('companies/c1/purchases', 'pcw', seller, { ...compra, stockProcessed: bool(false) }), S.OK);
  await expectStatus('una compra NO nace con el stock ya procesado',
    await create('companies/c1/purchases', 'pc4', admin, { ...compra, stockProcessed: bool(true) }), S.DENIED);
  await expectStatus('una compra NO nace con asiento',
    await create('companies/c1/purchases', 'pc5', admin, { ...compra, accountingEntryId: str('x') }), S.DENIED);
  await expectStatus('una compra NO nace pagada',
    await create('companies/c1/purchases', 'pc6', admin, { ...compra, status: str('paid') }), S.DENIED);
  await expectStatus('seller edita un borrador',
    await patch('companies/c1/purchases/pBorr', seller, { total: num(12) }), S.OK);
  await expectStatus('seller recibe una compra enviada',
    await patch('companies/c1/purchases/pEnv', seller, { status: str('received') }), S.OK);
  await expectStatus('nadie marca el stock como procesado desde el cliente',
    await patch('companies/c1/purchases/pBorr', admin, { stockProcessed: bool(true) }), S.DENIED);
  await expectStatus('NO se edita una compra recibida',
    await patch('companies/c1/purchases/pRec', admin, { total: num(99) }), S.DENIED);
  await expectStatus('NO se edita una compra pagada (antes sí)',
    await patch('companies/c1/purchases/pPag', admin, { total: num(99) }), S.DENIED);
  await expectStatus('NO se edita una compra cancelada (antes sí)',
    await patch('companies/c1/purchases/pCan', admin, { total: num(99), status: str('draft') }), S.DENIED);
  await expectStatus('un «pago» NO devuelve una compra pagada a recibida (dispararía el stock)',
    await patch('companies/c1/purchases/pPag', conta, { status: str('received') }), S.DENIED);
  await expectStatus('NO se paga una compra en borrador',
    await patch('companies/c1/purchases/pBorr', admin, { isPaid: bool(true), status: str('paid') }), S.DENIED);
  await expectStatus('el contador paga una compra recibida',
    await patch('companies/c1/purchases/pRec', conta, { isPaid: bool(true), status: str('paid'), paymentBankAccountId: str('b1') }), S.OK);
  await expectStatus('el cajero NO paga compras',
    await patch('companies/c1/purchases/p1', cashier, { paymentBankAccountId: str('b2') }), S.DENIED);
  // ── liquidación de compra (codDoc 03, 2026-11-05): solo la crea el servidor ──
  await seed('companies/c1/purchases', 'lcEnv', { status: str('sent'), issuedByCompany: bool(true), sriDocumentType: str('03'), total: num(10) });
  await seed('companies/c1/purchases', 'lcRec', { status: str('received'), issuedByCompany: bool(true), sriDocumentType: str('03'), isPaid: bool(false), total: num(10) });
  await expectStatus('nadie crea una liquidación desde el cliente (issuedByCompany)',
    await create('companies/c1/purchases', 'lc1', admin, { ...compra, status: str('sent'), issuedByCompany: bool(true), sriDocumentType: str('03') }), S.DENIED);
  await expectStatus('ni con el bloque settlement',
    await create('companies/c1/purchases', 'lc2', admin, { ...compra, settlement: str('x') }), S.DENIED);
  await expectStatus('una compra 03 REGISTRADA de un proveedor sigue como antes',
    await create('companies/c1/purchases', 'lc3', conta, { ...compra, sriDocumentType: str('03') }), S.OK);
  await expectStatus('NO se edita una liquidación enviada al SRI',
    await patch('companies/c1/purchases/lcEnv', admin, { total: num(99) }), S.DENIED);
  await expectStatus('NO se recibe a mano una liquidación (lo hace el trigger al autorizarse)',
    await patch('companies/c1/purchases/lcEnv', admin, { status: str('received') }), S.DENIED);
  await expectStatus('NO se convierte una compra enviada en liquidación',
    await patch('companies/c1/purchases/pEnv', admin, { issuedByCompany: bool(true) }), S.DENIED);
  await expectStatus('NO se marca autorizada una compra desde el cliente',
    await patch('companies/c1/purchases/pBorr', admin, { sriStatus: str('authorized') }), S.DENIED);
  await expectStatus('el contador paga una liquidación autorizada (recibida)',
    await patch('companies/c1/purchases/lcRec', conta, { isPaid: bool(true), status: str('paid'), paymentBankAccountId: str('b1') }), S.OK);
  await seed('companies/c1/purchases', 'lcRej', { status: str('sent'), issuedByCompany: bool(true), sriDocumentType: str('03'), sriStatus: str('rejected'), sriError: str('x'), total: num(10) });
  await expectStatus('una liquidación rechazada se reintenta (quitar sriStatus y sriError)',
    await req('companies/c1/purchases/lcRej?updateMask.fieldPaths=sriStatus&updateMask.fieldPaths=sriError', conta,
      { method: 'PATCH', body: JSON.stringify({ fields: {} }) }), S.OK);
  await seed('companies/c1/purchases', 'lcRej2', { status: str('sent'), issuedByCompany: bool(true), sriDocumentType: str('03'), sriStatus: str('rejected'), total: num(10) });
  await expectStatus('una liquidación rechazada se cancela',
    await patch('companies/c1/purchases/lcRej2', seller, { status: str('cancelled') }), S.OK);
  await expectStatus('NO se cancela una liquidación pendiente en el SRI',
    await patch('companies/c1/purchases/lcEnv', admin, { status: str('cancelled') }), S.DENIED);
  await seed('companies/c1/purchases', 'lcRej3', { status: str('sent'), issuedByCompany: bool(true), sriDocumentType: str('03'), sriStatus: str('rejected'), total: num(10) });
  await expectStatus('al cancelar una rechazada NO se cambia el total',
    await patch('companies/c1/purchases/lcRej3', admin, { status: str('cancelled'), total: num(1) }), S.DENIED);
  await expectStatus('una rechazada NO se marca autorizada desde el cliente',
    await patch('companies/c1/purchases/lcRej3', admin, { sriStatus: str('authorized') }), S.DENIED);
  await expectStatus('el cajero NO toca una liquidación rechazada',
    await patch('companies/c1/purchases/lcRej3', cashier, { status: str('cancelled') }), S.DENIED);
  await expectStatus('nadie toca el contador de liquidaciones (solo servidor)',
    await create('companies/c1/counters', 'purchaseSettlements', admin, { LC_001_001_2026: num(1) }), S.DENIED);
  await expectStatus('cajero de la 002 cobra una factura de la 001 con updatedBy',
    await patch('companies/c1/invoices/a3', caja2, { isPaid: bool(true), status: str('paid'), updatedBy: str('caja2') }), S.OK);
  await expectStatus('seller crea un proyecto',
    await create('companies/c1/tm-projects', 'pr1', seller, { name: str('Obra'), status: str('planning') }), S.OK);
  await expectStatus('cajero NO crea proyectos',
    await create('companies/c1/tm-projects', 'pr2', cashier, { name: str('Obra'), status: str('planning') }), S.DENIED);
  await expectStatus('seller crea un miembro del equipo',
    await create('companies/c1/tm-members', 'mb1', seller, { name: str('Ana') }), S.OK);
  await expectStatus('seller NO des-anula una factura',
    await patch('companies/c1/invoices/anulada2', seller, { status: str('issued') }), S.DENIED);
  await expectStatus('cajero NO cobra una factura anulada',
    await patch('companies/c1/invoices/anulada2', cashier, { isPaid: bool(true), status: str('paid') }), S.DENIED);

  // ── los puntos asignados solo los cambia el admin ────────────────────────
  await expectStatus('el cajero NO vacía sus propios puntos de emisión',
    await patch('companies/c1/company-users/caja2', caja2, { emissionPoints: list([]) }), S.DENIED);
  await expectStatus('el cajero NO se cambia el punto por defecto',
    await patch('companies/c1/company-users/caja2', caja2, { defaultEmissionPoint: str('001-001') }), S.DENIED);
  await expectStatus('el cajero sí edita otros datos de su perfil',
    await patch('companies/c1/company-users/caja2', caja2, { displayName: str('Caja dos') }), S.OK);
  await expectStatus('el admin asigna puntos de emisión',
    await patch('companies/c1/company-users/vende2', admin, { emissionPoints: list(['001-001', '002-001']) }), S.OK);

  // ── certificado de firma ─────────────────────────────────────────────────
  // La contraseña ya no vive en Firestore (Secret Manager, 2026-09-23) y los
  // datos del certificado los escribe solo uploadCertificate.
  const sriCon = extra => ({ mapValue: { fields: {
    environment: str('testing'),
    certificatePath: str('companies/c1/certificates/signing.p12'),
    certificateThumbprint: str('AA:BB'),
    ...extra,
  } } });

  await expectStatus('el admin cambia su configuración SRI',
    await patch('companies/c1', admin, { sri: sriCon({ environment: str('production') }) }), S.OK);
  await expectStatus('el admin NO guarda la contraseña del certificado',
    await patch('companies/c1', admin,
      { sri: sriCon({ certificatePassword: str('1234') }) }), S.DENIED);
  await expectStatus('el admin NO cambia la huella del certificado',
    await patch('companies/c1', admin,
      { sri: sriCon({ certificateThumbprint: str('CC:DD') }) }), S.DENIED);
  await expectStatus('el admin NO cambia la ruta del .p12',
    await patch('companies/c1', admin, { sri: sriCon({ certificatePath: str('otra/ruta.p12') }) }), S.DENIED);
  await expectStatus('un cajero no toca la configuración de la empresa',
    await patch('companies/c1', cashier, { sri: sriCon({}) }), S.DENIED);

  // ── el correo propio de la empresa ───────────────────────────────────────
  await seed('companies/c1/configuration', 'smtp', {
    host: str('smtp.gmail.com'), user: str('empresa@correo.com'), isActive: bool(true),
  });
  await seed('companies/c1/configuration', 'sri', { razonSocial: str('ACME') });

  await expectStatus('el admin ve el correo de su empresa',
    await req('companies/c1/configuration/smtp', admin), S.OK);
  await expectStatus('el cajero NO ve el correo de la empresa',
    await req('companies/c1/configuration/smtp', cashier), S.DENIED);
  await expectStatus('ni el admin lo escribe: lo hace el servidor',
    await patch('companies/c1/configuration/smtp', admin, { host: str('otro') }), S.DENIED);
  await expectStatus('el resto de configuration se sigue leyendo',
    await req('companies/c1/configuration/sri', cashier), S.OK);

  // ── la contraseña del correo saliente ────────────────────────────────────
  // Vive en claro en platform/defaults/smtpConfig/data. La regla general de
  // `defaults` dejaba leerla a cualquiera con sesión iniciada: un cajero, o un
  // miembro de un grupo de Conecta. Las reglas se suman, así que la exclusión
  // tiene que estar en la general, no solo en una regla estricta aparte.
  await seed('platform/defaults/smtpConfig', 'data', {
    host: str('smtp.gmail.com'), user: str('correo@empresa.com'), pass: str('secreto'),
  });
  await seed('platform/defaults/taxRates', 'iva15', { code: str('VAT15'), rate: num(15) });

  await expectStatus('el super admin lee la config SMTP',
    await req('platform/defaults/smtpConfig/data', superAdm), S.OK);
  await expectStatus('un cajero NO lee la contraseña del correo',
    await req('platform/defaults/smtpConfig/data', cashier), S.DENIED);
  await expectStatus('un admin de empresa NO lee la contraseña del correo',
    await req('platform/defaults/smtpConfig/data', admin), S.DENIED);
  await expectStatus('el administrador del canal NO lee la contraseña del correo',
    await req('platform/defaults/smtpConfig/data', canal), S.DENIED);
  await expectStatus('un cajero NO la reescribe',
    await patch('platform/defaults/smtpConfig/data', cashier, { pass: str('otro') }), S.DENIED);
  await expectStatus('ni el super admin escribe el correo de plataforma desde el navegador (va por savePlatformSmtp)',
    await patch('platform/defaults/smtpConfig/data', superAdm, { pass: str('en-claro') }), S.DENIED);
  await expectStatus('lo demás de defaults se sigue leyendo',
    await req('platform/defaults/taxRates/iva15', cashier), S.OK);

  // ── estado del SRI: solo lo pone el servidor (2026-09-30) ────────────────
  // La importación desde XML pasa a la callable importInvoices; desde el
  // cliente ya no se crea ni se marca una factura «autorizada por el SRI».
  await seed('companies/c1/invoices', 'pend', {
    seriesEstablishment: str('001'), seriesEmissionPoint: str('001'),
    status: str('issued'), sriStatus: str('rejected'), sriError: str('ERROR'), total: num(10) });
  await seed('companies/c1/invoices', 'pend2', {
    seriesEstablishment: str('001'), seriesEmissionPoint: str('001'),
    status: str('issued'), sriStatus: str('pending'), total: num(10) });
  await seed('companies/c1/invoices', 'aut', {
    seriesEstablishment: str('001'), seriesEmissionPoint: str('001'), status: str('issued'),
    isPaid: bool(false), sriStatus: str('authorized'), authorizationNumber: str('2409202601'), total: num(10) });
  await seed('companies/c1/imported-xml', 'clave1', { xml: str('<factura/>') });
  // Borra un campo: updateMask con el campo y sin valor (FieldValue.delete()).
  const borrar = (path, auth, campos) =>
    req(`${path}?${campos.map(k => `updateMask.fieldPaths=${k}`).join('&')}`, auth,
      { method: 'PATCH', body: JSON.stringify({ fields: {} }) });
  const nulo = { nullValue: null };

  await expectStatus('seller crea una factura sin sriStatus',
    await create('companies/c1/invoices', 's1', seller, { ...inv('001'), status: str('issued') }), S.OK);
  await expectStatus('seller crea una factura con sriStatus null (cleanDoc de la web)',
    await create('companies/c1/invoices', 's1b', seller, { ...inv('001'), sriStatus: nulo }), S.OK);
  await expectStatus('seller crea una factura con sriStatus not_required (empresa sin SRI)',
    await create('companies/c1/invoices', 's2', seller, { ...inv('001'), status: str('issued'), sriStatus: str('not_required') }), S.OK);
  await expectStatus('la NC de Conecta (emitida, sin sriStatus) se sigue creando',
    await create('companies/c1/invoices', 's2b', admin, { ...inv('001'), status: str('issued'),
      documentType: str('creditNote'), isCreditNote: bool(true), rectifiedInvoiceAuthNumber: str('2409202601'),
      source: str('conecta') }), S.OK);
  await expectStatus('cajero NO crea una factura ya autorizada',
    await create('companies/c1/invoices', 's3', cashier, { ...inv('001'), status: str('issued'), sriStatus: str('authorized') }), S.DENIED);
  await expectStatus('admin NO crea una factura ya autorizada',
    await create('companies/c1/invoices', 's4', admin, { ...inv('001'), status: str('issued'), sriStatus: str('authorized') }), S.DENIED);
  await expectStatus('admin NO crea una factura con sriStatus pending',
    await create('companies/c1/invoices', 's4b', admin, { ...inv('001'), sriStatus: str('pending') }), S.DENIED);
  await expectStatus('admin NO crea una factura imported: true',
    await create('companies/c1/invoices', 's5', admin, { ...inv('001'), imported: bool(true) }), S.DENIED);
  await expectStatus('admin NO crea una factura con authorizationNumber',
    await create('companies/c1/invoices', 's6', admin, { ...inv('001'), authorizationNumber: str('123') }), S.DENIED);
  await expectStatus('admin NO crea una factura con importedXmlId aunque sea null',
    await create('companies/c1/invoices', 's7', admin, { ...inv('001'), importedXmlId: nulo }), S.DENIED);

  await expectStatus('seller reintenta una rechazada borrando sriStatus (Conecta)',
    await borrar('companies/c1/invoices/pend', seller, ['sriStatus', 'sriError', 'updatedAt']), S.OK);
  await expectStatus('seller reintenta una pending poniendo sriStatus null (web)',
    await patch('companies/c1/invoices/pend2', seller, { sriStatus: nulo, updatedBy: str('libre') }), S.OK);
  await expectStatus('admin NO le quita el sriStatus a una autorizada',
    await borrar('companies/c1/invoices/aut', admin, ['sriStatus']), S.DENIED);
  await expectStatus('admin NO pasa una autorizada a not_required',
    await patch('companies/c1/invoices/aut', admin, { sriStatus: str('not_required') }), S.DENIED);
  await expectStatus('admin NO marca autorizada una factura',
    await patch('companies/c1/invoices/pend2', admin, { sriStatus: str('authorized') }), S.DENIED);
  await expectStatus('seller NO marca autorizada una not_required',
    await patch('companies/c1/invoices/s2', seller, { sriStatus: str('authorized') }), S.DENIED);
  await expectStatus('admin NO cambia el authorizationNumber',
    await patch('companies/c1/invoices/aut', admin, { authorizationNumber: str('999') }), S.DENIED);
  await expectStatus('admin NO le pone authorizationNumber a una que no lo tenía',
    await patch('companies/c1/invoices/s1', admin, { authorizationNumber: str('999') }), S.DENIED);
  await expectStatus('admin NO marca imported una factura existente',
    await patch('companies/c1/invoices/s1', admin, { imported: bool(true) }), S.DENIED);
  await expectStatus('cajero cobra una factura autorizada (solo pago)',
    await patch('companies/c1/invoices/aut', cashier, { isPaid: bool(true), status: str('paid'), updatedBy: str('k1') }), S.OK);
  await expectStatus('el admin anula una factura autorizada',
    await patch('companies/c1/invoices/aut', admin, { status: str('void'), isVoid: bool(true), updatedBy: str('adm') }), S.OK);

  // ── una factura autorizada no se edita (1.5, 2026-09-30) ──────────────────
  const autorizada = {
    seriesEstablishment: str('001'), seriesEmissionPoint: str('001'), status: str('issued'),
    isPaid: bool(false), sriStatus: str('authorized'), authorizationNumber: str('2409202601'),
    total: num(10), customerName: str('CLIENTE'), notes: str(''),
  };
  for (const id of ['g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8']) await seed('companies/c1/invoices', id, autorizada);
  await seed('companies/c1/invoices', 'libreEd', { ...autorizada, sriStatus: str('rejected') });

  await expectStatus('seller NO cambia el total de una autorizada',
    await patch('companies/c1/invoices/g1', seller, { total: num(1) }), S.DENIED);
  await expectStatus('cajero NO cambia el total de una autorizada',
    await patch('companies/c1/invoices/g1', cashier, { total: num(1) }), S.DENIED);
  await expectStatus('admin NO cambia las líneas de una autorizada',
    await patch('companies/c1/invoices/g1', admin, { lines: list(['x']) }), S.DENIED);
  await expectStatus('admin NO cambia el cliente de una autorizada',
    await patch('companies/c1/invoices/g1', admin, { customerName: str('OTRO') }), S.DENIED);
  await expectStatus('admin NO devuelve a borrador una autorizada',
    await patch('companies/c1/invoices/g1', admin, { status: str('draft') }), S.DENIED);
  await expectStatus('seller edita las notas de una autorizada',
    await patch('companies/c1/invoices/g2', seller, { notes: str('entregada'), updatedBy: str('libre') }), S.OK);
  await expectStatus('admin guarda pdfUrl de una autorizada',
    await patch('companies/c1/invoices/g3', admin, { pdfUrl: str('https://x/y.pdf') }), S.OK);
  await expectStatus('contador cobra una autorizada con banco (markPaid)',
    await patch('companies/c1/invoices/g4', conta, { status: str('paid'), isPaid: bool(true),
      paidAt: str('2026-09-30'), paymentBankAccountId: str('b1') }), S.OK);
  // Desde el 2026-10-14 el id del asiento de cobro es del servidor: el
  // prototipo de anticipos de la web lo escribía desde el navegador.
  await expectStatus('admin NO pone paymentEntryId al cobrar (asiento del servidor)',
    await patch('companies/c1/invoices/g5', admin, { status: str('paid'), isPaid: bool(true),
      paidAt: str('2026-09-30'), paymentEntryId: str('e1'), updatedAt: str('ahora') }), S.DENIED);
  await expectStatus('cajero NO pone paymentEntryId en una factura sin autorizar',
    await patch('companies/c1/invoices/f001', cashier, { paymentEntryId: str('e1') }), S.DENIED);
  await expectStatus('admin anula una autorizada como Conectate (voidedAt, updatedBy)',
    await patch('companies/c1/invoices/g6', admin, { status: str('void'), isVoid: bool(true),
      voidedAt: str('ahora'), updatedBy: str('adm'), updatedAt: str('ahora') }), S.OK);
  await expectStatus('admin devuelve a emitida una autorizada anulada (markIssued)',
    await patch('companies/c1/invoices/g6', admin, { status: str('issued'), isVoid: bool(false), isPaid: bool(false) }), S.OK);
  await expectStatus('seller NO anula una autorizada',
    await patch('companies/c1/invoices/g7', seller, { status: str('void'), isVoid: bool(true) }), S.DENIED);
  await expectStatus('cajero NO cobra y cambia el total a la vez',
    await patch('companies/c1/invoices/g8', cashier, { status: str('paid'), isPaid: bool(true), total: num(1) }), S.DENIED);
  await expectStatus('una rechazada (no autorizada) sí se edita',
    await patch('companies/c1/invoices/libreEd', seller, { total: num(12) }), S.OK);

  await expectStatus('un cajero de la empresa lee el XML importado',
    await req('companies/c1/imported-xml/clave1', cashier), S.OK);
  await expectStatus('otra empresa NO lee el XML importado',
    await req('companies/c1/imported-xml/clave1', ajeno), S.DENIED);
  await expectStatus('ni el admin crea un XML importado',
    await create('companies/c1/imported-xml', 'clave2', admin, { xml: str('<factura/>') }), S.DENIED);
  await expectStatus('ni el admin reescribe un XML importado',
    await patch('companies/c1/imported-xml/clave1', admin, { xml: str('<otra/>') }), S.DENIED);
  await expectStatus('ni el admin borra un XML importado',
    await del('companies/c1/imported-xml/clave1', admin), S.DENIED);

  // ── base contable (3.1, 2026-09-30) ────────────────────────────────────
  await expectStatus('el contador crea una cuenta del plan',
    await create('companies/c1/chart_of_accounts', '9_9', conta, { code: str('9.9'), name: str('X') }), S.OK);
  await expectStatus('un vendedor NO crea cuentas',
    await create('companies/c1/chart_of_accounts', '9_8', seller, { code: str('9.8'), name: str('X') }), S.DENIED);
  await expectStatus('el contador abre un ejercicio',
    await create('companies/c1/accounting_periods', 'y2026', conta, { year: num(2026), status: str('open') }), S.OK);
  await expectStatus('un cajero NO abre ejercicios',
    await create('companies/c1/accounting_periods', 'y2027', cashier, { year: num(2027), status: str('open') }), S.DENIED);
  await expectStatus('el contador guarda las cuentas de los asientos',
    await create('companies/c1/settings', 'accounting', conta, { updatedBy: str('t1') }), S.OK);
  await expectStatus('un vendedor NO reescribe las cuentas de los asientos',
    await patch('companies/c1/settings/accounting', seller, { updatedBy: str('libre') }), S.DENIED);
  await expectStatus('un cajero NO reescribe las cuentas de los asientos',
    await patch('companies/c1/settings/accounting', cashier, { updatedBy: str('k1') }), S.DENIED);
  await expectStatus('el admin guarda las cuentas de los asientos',
    await patch('companies/c1/settings/accounting', admin, { updatedBy: str('adm') }), S.OK);
  await expectStatus('cualquiera de la empresa lee la configuración',
    await req('companies/c1/settings/accounting', cashier), S.OK);
  await expectStatus('otra empresa NO la lee',
    await req('companies/c1/settings/accounting', ajeno), S.DENIED);
  await expectStatus('el contador NO escribe otra configuración que no sea la contable',
    await create('companies/c1/settings', 'otra', conta, { x: str('1') }), S.DENIED);

  // ── artículos: el cajero los ve y, desde el 2026-10-08, los crea sin
  // existencias; no edita ni borra los que ya están ───────────────────────
  await seed('companies/c1/products', 'p1', { sku: str('A-1'), name: str('Gorra'), price: num(10) });
  await expectStatus('el cajero ve los artículos',
    await req('companies/c1/products/p1', cashier), S.OK);
  await expectStatus('el cajero crea un artículo sin existencias',
    await create('companies/c1/products', 'p2', cashier, { sku: str('A-2'), name: str('X') }), S.OK);
  await expectStatus('el cajero crea un artículo con stockQty 0',
    await create('companies/c1/products', 'p2b', cashier, { sku: str('A-2B'), name: str('X'), stockQty: num(0) }), S.OK);
  await expectStatus('el cajero NO crea un artículo con existencias de entrada',
    await create('companies/c1/products', 'p2c', cashier, { sku: str('A-2C'), name: str('X'), stockQty: num(5) }), S.DENIED);
  await expectStatus('el cajero NO cambia el precio de un artículo',
    await patch('companies/c1/products/p1', cashier, { price: num(1) }), S.DENIED);
  await expectStatus('ni el del artículo que él mismo creó',
    await patch('companies/c1/products/p2', cashier, { price: num(1) }), S.DENIED);
  await expectStatus('el cajero NO borra un artículo',
    await del('companies/c1/products/p1', cashier), S.DENIED);
  await seed('companies/c1/products/p1/variants', 'v1', { name: str('Talla M'), price: num(10) });
  await expectStatus('el cajero NO cambia una variante',
    await patch('companies/c1/products/p1/variants/v1', cashier, { price: num(1) }), S.DENIED);
  await expectStatus('el vendedor sí cambia una variante',
    await patch('companies/c1/products/p1/variants/v1', seller, { price: num(9) }), S.OK);
  await expectStatus('el vendedor crea artículos',
    await create('companies/c1/products', 'p3', seller, { sku: str('A-3'), name: str('Y') }), S.OK);
  await expectStatus('el vendedor edita artículos',
    await patch('companies/c1/products/p1', seller, { price: num(11) }), S.OK);
  await expectStatus('el admin crea artículos',
    await create('companies/c1/products', 'p4', admin, { sku: str('A-4'), name: str('Z') }), S.OK);
  // Desde el 2026-10-07 el contador crea el artículo de su compra, sin
  // existencias de entrada; no edita el catálogo.
  await expectStatus('el contador crea un artículo',
    await create('companies/c1/products', 'p5', conta, { sku: str('A-5'), name: str('W'), stockQty: num(0) }), S.OK);
  await expectStatus('pero no con existencias de entrada',
    await create('companies/c1/products', 'p6', conta, { sku: str('A-6'), name: str('V'), stockQty: num(50) }), S.DENIED);
  await expectStatus('ni edita un artículo',
    await patch('companies/c1/products/p1', conta, { price: num(1) }), S.DENIED);

  // ── formas de pago de la empresa (2026-10-05) ───────────────────────────
  const forma = (name, code, cuenta = '') => ({
    name: str(name), sriCode: str(code), bankAccountId: str(cuenta), isActive: bool(true) });
  await expectStatus('el admin crea una forma de pago',
    await create('companies/c1/paymentMethods', 'fp1', admin, forma('Transferencia Pichincha', '20', 'b1')), S.OK);
  await expectStatus('el contador crea una forma de pago',
    await create('companies/c1/paymentMethods', 'fp2', conta, forma('Efectivo caja', '01', 'b2')), S.OK);
  await expectStatus('el vendedor NO crea formas de pago (la regla por defecto se lo daría)',
    await create('companies/c1/paymentMethods', 'fp3', seller, forma('Otra', '20')), S.DENIED);
  await expectStatus('el cajero NO crea formas de pago',
    await create('companies/c1/paymentMethods', 'fp4', cashier, forma('Otra', '20')), S.DENIED);
  await expectStatus('un código que no es de la Tabla 24 no entra',
    await create('companies/c1/paymentMethods', 'fp5', admin, forma('Inventada', '99')), S.DENIED);
  await expectStatus('el nombre no puede ir vacío',
    await create('companies/c1/paymentMethods', 'fp6', admin, forma('', '01')), S.DENIED);
  await expectStatus('el cajero las lee (las elige al facturar)',
    await req('companies/c1/paymentMethods/fp1', cashier), S.OK);
  await expectStatus('otra empresa no las lee',
    await req('companies/c1/paymentMethods/fp1', ajeno), S.DENIED);
  await expectStatus('el contador NO borra formas de pago',
    await del('companies/c1/paymentMethods/fp2', conta), S.DENIED);
  await expectStatus('el admin borra una forma de pago',
    await del('companies/c1/paymentMethods/fp2', admin), S.OK);

  // Cobrar al emitir: Conecta marca isPaid SIN cambiar el estado, para que la
  // factura siga 'issued' y el asiento de la venta salga al autorizarla.
  await seed('companies/c1/invoices', 'alEmitir', {
    seriesEstablishment: str('001'), status: str('issued'), isPaid: bool(false), total: num(10) });
  await expectStatus('el cajero la cobra al emitir sin tocar el estado',
    await patch('companies/c1/invoices/alEmitir', cashier, {
      isPaid: bool(true), paidAt: { timestampValue: new Date().toISOString() }, paymentBankAccountId: str('b1') }), S.OK);

  // ── asientos manuales (3.2, 2026-10-05): el contador numera y crea ─────
  await expectStatus('el contador numera asientos (counters/journal_entries)',
    await patch('companies/c1/counters/journal_entries', conta, { journal_2026: num(1) }), S.OK);
  await expectStatus('el contador NO toca la numeración de facturas',
    await patch('companies/c1/counters/invoices', conta, { n_2026: num(9) }), S.DENIED);
  await expectStatus('el contador crea un asiento en borrador',
    await create('companies/c1/journal_entries', 'je1', conta, { status: str('draft'), type: str('manual') }), S.OK);
  await expectStatus('el vendedor NO crea asientos',
    await create('companies/c1/journal_entries', 'je2', seller, { status: str('draft'), type: str('manual') }), S.DENIED);
  await expectStatus('el contador edita su borrador y sigue en borrador',
    await patch('companies/c1/journal_entries/je1', conta, { description: str('Ajuste de caja') }), S.OK);
  await expectStatus('el contador lo contabiliza',
    await patch('companies/c1/journal_entries/je1', conta, { status: str('posted') }), S.OK);
  await expectStatus('contabilizado no vuelve a borrador',
    await patch('companies/c1/journal_entries/je1', conta, { status: str('draft') }), S.DENIED);

  // ── asientos contabilizados y conciliación bancaria (2026-10-07) ──────────
  const ts = () => ({ timestampValue: new Date().toISOString() });
  const linea = monto => ({ arrayValue: { values: [{ mapValue: { fields: {
    id: str('l1'), accountCode: str('1.1.01'), debit: num(monto), credit: num(0) } } }] } });
  await seed('companies/c1/journal_entries', 'jeB', { status: str('draft'), type: str('manual'), lines: linea(10) });
  await expectStatus('un borrador sigue editable (líneas)',
    await patch('companies/c1/journal_entries/jeB', conta, { lines: linea(20) }), S.OK);
  await expectStatus('un borrador pasa a contabilizado con sus líneas en la misma escritura (web)',
    await patch('companies/c1/journal_entries/jeB', admin, { lines: linea(30), status: str('posted') }), S.OK);
  await expectStatus('un asiento contabilizado NO cambia sus líneas',
    await patch('companies/c1/journal_entries/jeB', admin, { lines: linea(99) }), S.DENIED);
  await expectStatus('un asiento contabilizado NO cambia su fecha',
    await patch('companies/c1/journal_entries/jeB', admin, { date: ts() }), S.DENIED);
  await expectStatus('ni se anula cambiando además las líneas',
    await patch('companies/c1/journal_entries/jeB', admin, { status: str('cancelled'), lines: linea(0) }), S.DENIED);
  await expectStatus('contabilizado → anulado con los campos de anulación, sí',
    await patch('companies/c1/journal_entries/jeB', conta, {
      status: str('cancelled'), cancelledAt: ts(), cancelledBy: str('t1'),
      cancelReason: str('Error de digitación'), updatedAt: ts(), updatedBy: str('t1') }), S.OK);

  // extracto abierto, con un movimiento emparejado a un asiento conciliado
  const stmt = (extra = {}) => ({ bankAccountId: str('b1'), periodKey: str('2026-09'),
    status: str('in_progress'), ...extra });
  await seed('companies/c1/journal_entries', 'jeC', { status: str('posted'), type: str('manual'), lines: linea(50) });
  await expectStatus('el contador crea el extracto del mes',
    await create('companies/c1/bank_statements', 'b1_2026-09', conta, stmt({ status: str('draft') })), S.OK);
  await expectStatus('el vendedor NO crea extractos',
    await create('companies/c1/bank_statements', 'b1_2026-08', seller, stmt()), S.DENIED);
  await expectStatus('el cajero NO lee extractos',
    await req('companies/c1/bank_statements/b1_2026-09', cashier), S.DENIED);
  await expectStatus('extracto sin cuenta bancaria, no',
    await create('companies/c1/bank_statements', 'x_2026-09', admin, { status: str('draft') }), S.DENIED);
  await expectStatus('no nace conciliado',
    await create('companies/c1/bank_statements', 'b1_2026-07', admin, stmt({ status: str('reconciled') })), S.DENIED);
  await expectStatus('el contador agrega un movimiento',
    await create('companies/c1/bank_statements/b1_2026-09/transactions', 'h1', conta, {
      hash: str('h1'), amountCents: { integerValue: '5000' }, status: str('unmatched'), kind: str('normal') }), S.OK);
  await expectStatus('el cajero NO agrega movimientos',
    await create('companies/c1/bank_statements/b1_2026-09/transactions', 'h9', cashier, { status: str('unmatched') }), S.DENIED);
  await expectStatus('el contador crea el emparejamiento',
    await create('companies/c1/bank_statements/b1_2026-09/matches', 'm1', conta, {
      txIds: list(['h1']), kind: str('manual'), createdBy: str('t1') }), S.OK);
  await expectStatus('un emparejamiento no se edita',
    await patch('companies/c1/bank_statements/b1_2026-09/matches/m1', admin, { kind: str('auto') }), S.DENIED);
  await expectStatus('el vendedor NO lee emparejamientos',
    await req('companies/c1/bank_statements/b1_2026-09/matches/m1', seller), S.DENIED);
  await expectStatus('el contador marca el movimiento emparejado',
    await patch('companies/c1/bank_statements/b1_2026-09/transactions/h1', conta, {
      status: str('matched'), matchId: str('m1') }), S.OK);
  await expectStatus('el contador marca el asiento como conciliado',
    await create('companies/c1/bank_reconciled_entries', 'jeC', conta, {
      lineIds: list(['l1']), statementId: str('b1_2026-09'), bankAccountId: str('b1'), matchIds: list(['m1']) }), S.OK);
  await expectStatus('el vendedor NO marca asientos conciliados',
    await create('companies/c1/bank_reconciled_entries', 'jeX', seller, { statementId: str('b1_2026-09') }), S.DENIED);
  await expectStatus('marca sin extracto, no',
    await create('companies/c1/bank_reconciled_entries', 'jeY', admin, { lineIds: list(['l1']) }), S.DENIED);
  await expectStatus('un movimiento emparejado NO se borra',
    await del('companies/c1/bank_statements/b1_2026-09/transactions/h1', admin), S.DENIED);
  await expectStatus('NO se anula un asiento conciliado',
    await patch('companies/c1/journal_entries/jeC', admin, {
      status: str('cancelled'), cancelledAt: ts(), cancelledBy: str('adm'), cancelReason: str('x') }), S.DENIED);

  // conciliar cierra el extracto
  await expectStatus('el contador concilia el extracto',
    await patch('companies/c1/bank_statements/b1_2026-09', conta, {
      status: str('reconciled'), reconciledAt: ts(), reconciledBy: str('t1') }), S.OK);
  await expectStatus('extracto conciliado: NO se edita',
    await patch('companies/c1/bank_statements/b1_2026-09', admin, { closingBalance: num(1) }), S.DENIED);
  await expectStatus('extracto conciliado: NO se agregan movimientos',
    await create('companies/c1/bank_statements/b1_2026-09/transactions', 'h2', admin, { status: str('unmatched') }), S.DENIED);
  await expectStatus('extracto conciliado: NO se desempareja un movimiento',
    await patch('companies/c1/bank_statements/b1_2026-09/transactions/h1', admin, { status: str('unmatched') }), S.DENIED);
  await expectStatus('extracto conciliado: NO se borra un emparejamiento',
    await del('companies/c1/bank_statements/b1_2026-09/matches/m1', admin), S.DENIED);
  await expectStatus('extracto conciliado: NO se quita la marca del asiento',
    await del('companies/c1/bank_reconciled_entries/jeC', admin), S.DENIED);
  await expectStatus('extracto conciliado: el admin NO lo borra',
    await del('companies/c1/bank_statements/b1_2026-09', admin), S.DENIED);
  await expectStatus('el contador NO lo reabre',
    await patch('companies/c1/bank_statements/b1_2026-09', conta, { status: str('in_progress') }), S.DENIED);
  await expectStatus('el admin NO lo reabre cambiando además los saldos',
    await patch('companies/c1/bank_statements/b1_2026-09', admin, { status: str('in_progress'), closingBalance: num(1) }), S.DENIED);
  await expectStatus('el admin lo reabre',
    await patch('companies/c1/bank_statements/b1_2026-09', admin, {
      status: str('in_progress'), reconciledAt: { nullValue: null }, reconciledBy: { nullValue: null } }), S.OK);

  // reabierto: se deshace la conciliación y ya se puede anular el asiento
  await expectStatus('reabierto: el contador quita la marca del asiento',
    await del('companies/c1/bank_reconciled_entries/jeC', conta), S.OK);
  await expectStatus('reabierto: se borra el emparejamiento',
    await del('companies/c1/bank_statements/b1_2026-09/matches/m1', conta), S.OK);
  await expectStatus('reabierto: se desempareja el movimiento',
    await patch('companies/c1/bank_statements/b1_2026-09/transactions/h1', conta, { status: str('unmatched') }), S.OK);
  await expectStatus('desemparejado: el movimiento ya se borra',
    await del('companies/c1/bank_statements/b1_2026-09/transactions/h1', conta), S.OK);
  await expectStatus('sin marca de conciliación, el asiento se anula',
    await patch('companies/c1/journal_entries/jeC', admin, {
      status: str('cancelled'), cancelledAt: ts(), cancelledBy: str('adm'), cancelReason: str('x') }), S.OK);
  await expectStatus('el contador NO borra extractos',
    await del('companies/c1/bank_statements/b1_2026-09', conta), S.DENIED);
  await expectStatus('el admin borra un extracto no conciliado',
    await del('companies/c1/bank_statements/b1_2026-09', admin), S.OK);

  // La web crea el extracto y sus movimientos en un mismo writeBatch.
  const proj = process.env.GCLOUD_PROJECT || 'demo-facturaec';
  const docs = `projects/${proj}/databases/(default)/documents`;
  const commit = (auth, writes) => fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8181'}/v1/${docs}:commit`,
    { method: 'POST', headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes }) });
  const nuevo = (path, fields) => ({ update: { name: `${docs}/${path}`, fields },
    currentDocument: { exists: false } });
  await expectStatus('extracto + movimientos en un solo batch (web), sí',
    await commit(conta, [
      nuevo('companies/c1/bank_statements/web1', stmt({ status: str('draft') })),
      nuevo('companies/c1/bank_statements/web1/transactions/t1', { status: str('unmatched'), debit: num(1) }),
    ]), S.OK);
  await expectStatus('pero no en un batch que lo crea conciliado',
    await commit(conta, [
      nuevo('companies/c1/bank_statements/web2', stmt({ status: str('reconciled') })),
      nuevo('companies/c1/bank_statements/web2/transactions/t1', { status: str('unmatched') }),
    ]), S.DENIED);

  // ── retenciones (2.2, 2026-10-06) ─────────────────────────────────────────
  const ret = (extra = {}) => ({ seriesEstablishment: str('001'), seriesEmissionPoint: str('001'),
    status: str('issued'), totalRetained: num(5), ...extra });
  await expectStatus('el contador numera retenciones (counters/retentions)',
    await patch('companies/c1/counters/retentions', conta, { n_001_001_2026: num(1) }), S.OK);
  await expectStatus('el contador emite una retención',
    await create('companies/c1/retentions', 'rc1', conta, ret()), S.OK);
  await expectStatus('nadie crea una retención ya autorizada',
    await create('companies/c1/retentions', 'rc2', admin, ret({ sriStatus: str('authorized') })), S.DENIED);
  await expectStatus('ni con número de autorización',
    await create('companies/c1/retentions', 'rc3', admin, ret({ authorizationNumber: str('123') })), S.DENIED);
  await seed('companies/c1/retentions', 'rechazada', { ...ret(), sriStatus: str('rejected'), sriError: str('x') });
  await expectStatus('el cliente no la marca autorizada',
    await patch('companies/c1/retentions/rechazada', admin, { sriStatus: str('authorized') }), S.DENIED);
  await expectStatus('reintentar: borrar sriStatus y sriError, sí',
    await patch('companies/c1/retentions/rechazada', admin, { sriStatus: undefined, sriError: undefined }), S.OK);

  // ── notas de débito (2026-10-06): mismas defensas que las retenciones ────
  const nd = (extra = {}) => ({ seriesEstablishment: str('001'), seriesEmissionPoint: str('001'),
    status: str('issued'), total: num(57.5), ...extra });
  await expectStatus('el contador numera notas de débito (counters/debitNotes)',
    await patch('companies/c1/counters/debitNotes', conta, { n_001_001_2026: num(1) }), S.OK);
  await expectStatus('el vendedor emite una nota de débito',
    await create('companies/c1/debitNotes', 'nd1', seller, nd()), S.OK);
  await expectStatus('el cajero NO emite notas de débito',
    await create('companies/c1/debitNotes', 'nd2', cashier, nd()), S.DENIED);
  await expectStatus('nadie crea una nota de débito ya autorizada',
    await create('companies/c1/debitNotes', 'nd3', admin, nd({ sriStatus: str('authorized') })), S.DENIED);
  await expectStatus('ni con clave de acceso',
    await create('companies/c1/debitNotes', 'nd4', admin, nd({ accessKey: str('123') })), S.DENIED);
  await seed('companies/c1/debitNotes', 'ndRechazada', { ...nd(), sriStatus: str('rejected'), sriError: str('x') });
  await expectStatus('el cliente no marca autorizada una nota de débito',
    await patch('companies/c1/debitNotes/ndRechazada', admin, { sriStatus: str('authorized') }), S.DENIED);
  await expectStatus('reintentar la nota de débito: borrar sriStatus y sriError',
    await patch('companies/c1/debitNotes/ndRechazada', admin, { sriStatus: undefined, sriError: undefined }), S.OK);

  // La compra recibida se liga a su retención, una vez.
  await seed('companies/c1/purchases', 'pRec', { status: str('received'), stockProcessed: bool(true), total: num(100) });
  await seed('companies/c1/purchases', 'pRec2', { status: str('received'), stockProcessed: bool(true), total: num(100) });
  await expectStatus('el vendedor liga la compra recibida a su retención',
    await patch('companies/c1/purchases/pRec', seller, { retentionId: str('rc1') }), S.OK);
  await expectStatus('una compra ya ligada no cambia de retención',
    await patch('companies/c1/purchases/pRec', seller, { retentionId: str('rechazada') }), S.DENIED);
  await expectStatus('no se liga a una retención que no existe',
    await patch('companies/c1/purchases/pRec2', seller, { retentionId: str('noExiste') }), S.DENIED);
  await expectStatus('ligar no deja cambiar el total de paso',
    await patch('companies/c1/purchases/pRec2', seller, { retentionId: str('rc1'), total: num(1) }), S.DENIED);

  // El contador da de alta proveedores (2026-10-07), no clientes.
  const proveedor = (roles) => ({ taxId: str('1790000000001'), name: str('PROVEEDOR S.A.'), roles: list(roles) });
  await expectStatus('el contador crea un proveedor',
    await create('companies/c1/personas', 'prov1', conta, proveedor(['supplier'])), S.OK);
  await expectStatus('el contador NO crea un cliente',
    await create('companies/c1/personas', 'cli1', conta, proveedor(['customer'])), S.DENIED);
  await expectStatus('ni un cliente-proveedor',
    await create('companies/c1/personas', 'cli2', conta, proveedor(['customer', 'supplier'])), S.DENIED);
  await expectStatus('el contador edita su proveedor',
    await patch('companies/c1/personas/prov1', conta, { name: str('PROVEEDOR NUEVO S.A.') }), S.OK);
  await expectStatus('pero no lo vuelve cliente',
    await patch('companies/c1/personas/prov1', conta, { roles: list(['supplier', 'customer']) }), S.DENIED);
  await seed('companies/c1/personas', 'cliX', { taxId: str('1700000000'), name: str('CLIENTE'), roles: list(['customer']) });
  await expectStatus('a un cliente le suma el papel de proveedor y sus datos',
    await patch('companies/c1/personas/cliX', conta, {
      roles: list(['customer', 'supplier']),
      supplierData: { mapValue: { fields: { code: str('PRV-0001') } } },
    }), S.OK);
  await expectStatus('pero no le cambia los datos de cliente',
    await patch('companies/c1/personas/cliX', conta, { name: str('OTRO NOMBRE') }), S.DENIED);
  await expectStatus('ni le quita el papel de cliente',
    await patch('companies/c1/personas/cliX', conta, { roles: list(['supplier']) }), S.DENIED);
  await expectStatus('el cajero sigue creando clientes',
    await create('companies/c1/personas', 'cli3', cashier, proveedor(['customer'])), S.OK);
  // El cajero crea proveedores y clientes-proveedores (2026-10-08), pero no
  // edita ni borra fichas que ya existen.
  await expectStatus('el cajero crea un proveedor',
    await create('companies/c1/personas', 'prov2', cashier, proveedor(['supplier'])), S.OK);
  await expectStatus('el cajero crea un cliente-proveedor',
    await create('companies/c1/personas', 'cli4', cashier, proveedor(['customer', 'supplier'])), S.OK);
  await expectStatus('el cajero NO edita un cliente',
    await patch('companies/c1/personas/cliX', cashier, { email: str('otro@x.com') }), S.DENIED);
  await expectStatus('ni el que él mismo creó',
    await patch('companies/c1/personas/cli3', cashier, { name: str('OTRO') }), S.DENIED);
  await expectStatus('ni le suma el papel de proveedor a un cliente',
    await patch('companies/c1/personas/cli3', cashier, { roles: list(['customer', 'supplier']) }), S.DENIED);
  await expectStatus('el cajero NO borra personas',
    await del('companies/c1/personas/cli3', cashier), S.DENIED);
  await expectStatus('el vendedor edita un cliente',
    await patch('companies/c1/personas/cli3', seller, { name: str('CLIENTE TRES') }), S.OK);
  // Nómina (D-N3, D-N8): la ficha pública no guarda sueldo, IESS, fechas ni contrato.
  const empleado = (employeeData) => ({
    taxId: str('1700000001'), name: str('EMPLEADO'), roles: list(['employee']),
    employeeData: { mapValue: { fields: employeeData } },
  });
  await expectStatus('la ficha de empleado con cargo y departamento se crea',
    await create('companies/c1/personas', 'emp1', seller,
      empleado({ code: str('E1'), position: str('Vendedor'), department: str('Ventas') })), S.OK);
  for (const [campo, valor] of [
    ['salary', { doubleValue: 1000 }], ['iessNumber', str('123')], ['hireDate', str('2026-01-01')],
    ['endDate', str('2026-12-31')], ['contractType', str('indefinido')],
  ]) {
    await expectStatus(`NO se crea una ficha con ${campo}`,
      await create('companies/c1/personas', `emp-${campo}`, seller, empleado({ [campo]: valor })), S.DENIED);
    await expectStatus(`NO se agrega ${campo} a una ficha`,
      await patch('companies/c1/personas/emp1', seller, { employeeData: { mapValue: { fields: { [campo]: valor } } } }), S.DENIED);
  }
  await expectStatus('ni el admin escribe el sueldo en la ficha',
    await patch('companies/c1/personas/emp1', admin, { employeeData: { mapValue: { fields: { salary: { doubleValue: 1000 } } } } }), S.DENIED);
  // Colecciones legadas: igual.
  await seed('companies/c1/customers', 'lc1', { name: str('LEGADO') });
  await expectStatus('legado: el cajero crea un cliente',
    await create('companies/c1/customers', 'lc2', cashier, { name: str('NUEVO') }), S.OK);
  await expectStatus('legado: el cajero NO lo edita',
    await patch('companies/c1/customers/lc1', cashier, { name: str('X') }), S.DENIED);
  await expectStatus('legado: el cajero crea un proveedor',
    await create('companies/c1/suppliers', 'ls1', cashier, { name: str('PROV') }), S.OK);
  await expectStatus('legado: el cajero NO edita un proveedor',
    await patch('companies/c1/suppliers/ls1', cashier, { name: str('X') }), S.DENIED);
  await expectStatus('legado: el vendedor edita un proveedor',
    await patch('companies/c1/suppliers/ls1', seller, { name: str('Y') }), S.OK);

  // Corregir el sustento tributario de una compra recibida o pagada (2026-10-08).
  await seed('companies/c1/purchases', 'pSusRec', { status: str('received'), stockProcessed: bool(true), sriSustentoCode: str('01'), total: num(100) });
  await seed('companies/c1/purchases', 'pSusPag', { status: str('paid'), isPaid: bool(true), sriSustentoCode: str('01'), total: num(100) });
  await seed('companies/c1/purchases', 'pSusRet', { status: str('received'), sriSustentoCode: str('01'), retentionId: str('rc1'), total: num(100) });
  await seed('companies/c1/purchases', 'pSusCan', { status: str('cancelled'), sriSustentoCode: str('01'), total: num(100) });
  await expectStatus('el contador corrige el sustento de una compra recibida',
    await patch('companies/c1/purchases/pSusRec', conta, { sriSustentoCode: str('02'), updatedBy: str('conta') }), S.OK);
  await expectStatus('el admin corrige el sustento de una compra pagada',
    await patch('companies/c1/purchases/pSusPag', admin, { sriSustentoCode: str('07') }), S.OK);
  await expectStatus('el vendedor NO corrige el sustento de una compra recibida',
    await patch('companies/c1/purchases/pSusRec', seller, { sriSustentoCode: str('06') }), S.DENIED);
  await expectStatus('el cajero tampoco',
    await patch('companies/c1/purchases/pSusRec', cashier, { sriSustentoCode: str('06') }), S.DENIED);
  await expectStatus('con retención ya ligada, el sustento no se cambia',
    await patch('companies/c1/purchases/pSusRet', admin, { sriSustentoCode: str('02') }), S.DENIED);
  await expectStatus('una compra cancelada no se corrige',
    await patch('companies/c1/purchases/pSusCan', admin, { sriSustentoCode: str('02') }), S.DENIED);
  await expectStatus('un código fuera de la tabla 5 vigente (00), no',
    await patch('companies/c1/purchases/pSusRec', conta, { sriSustentoCode: str('00') }), S.DENIED);
  await expectStatus('ni uno sin ceros (1)',
    await patch('companies/c1/purchases/pSusRec', conta, { sriSustentoCode: str('1') }), S.DENIED);
  await expectStatus('ni borrarlo',
    await patch('companies/c1/purchases/pSusRec', conta, { sriSustentoCode: undefined }), S.DENIED);
  await expectStatus('corregir el sustento no deja cambiar el total de paso',
    await patch('companies/c1/purchases/pSusRec', conta, { sriSustentoCode: str('03'), total: num(1) }), S.DENIED);
  await expectStatus('ni tocar el asiento',
    await patch('companies/c1/purchases/pSusRec', admin, { sriSustentoCode: str('03'), accountingEntryId: str('x') }), S.DENIED);

  // ── Ejercicio cerrado: no se anula (2026-10-08) ──────────────────────────
  const at = iso => ({ timestampValue: iso });
  await seed('companies/c1/accounting_periods', 'y2025', { year: num(2025), status: str('closed') });
  await seed('companies/c1/accounting_periods', 'y2026', { year: num(2026), status: str('open') });
  await seed('companies/c1/accounting_periods', 'pWeb', { year: num(2024), status: str('closed') });
  await seed('companies/c1/journal_entries', 'jeCer', { status: str('posted'), type: str('manual'), periodId: str('y2025'), lines: linea(5) });
  await seed('companies/c1/journal_entries', 'jeAbi', { status: str('posted'), type: str('manual'), periodId: str('y2026'), lines: linea(5) });
  await seed('companies/c1/journal_entries', 'jeWeb', { status: str('posted'), type: str('automatic'), periodId: str('pWeb'), lines: linea(5) });
  const docEmitido = (extra = {}) => ({ seriesEstablishment: str('001'), seriesEmissionPoint: str('001'),
    status: str('issued'), isVoid: bool(false), total: num(10), ...extra });
  const anular = () => ({ status: str('void'), isVoid: bool(true), voidedAt: ts(), updatedAt: ts(), updatedBy: str('adm') });
  await seed('companies/c1/invoices', 'fCer', docEmitido({ fiscalYear: str('2025') }));
  await seed('companies/c1/invoices', 'fAbi', docEmitido({ fiscalYear: str('2026') }));
  await seed('companies/c1/invoices', 'fSinEj', docEmitido({ fiscalYear: str('2023') }));
  await seed('companies/c1/invoices', 'fAsiento', docEmitido({ accountingEntryId: str('jeWeb') }));
  await seed('companies/c1/invoices', 'ncCer', docEmitido({ fiscalYear: str('2025'), isCreditNote: bool(true), documentType: str('creditNote') }));
  await seed('companies/c1/invoices', 'fCerAut', docEmitido({ fiscalYear: str('2025'), sriStatus: str('authorized') }));
  await expectStatus('ejercicio 2025 cerrado: el admin NO anula la factura',
    await patch('companies/c1/invoices/fCer', admin, anular()), S.DENIED);
  await expectStatus('ni con solo isVoid',
    await patch('companies/c1/invoices/fCer', admin, { isVoid: bool(true) }), S.DENIED);
  await expectStatus('ni con solo status void',
    await patch('companies/c1/invoices/fCer', admin, { status: str('void') }), S.DENIED);
  await expectStatus('ni una autorizada por el SRI',
    await patch('companies/c1/invoices/fCerAut', admin, anular()), S.DENIED);
  await expectStatus('ni una nota de crédito del ejercicio cerrado',
    await patch('companies/c1/invoices/ncCer', admin, anular()), S.DENIED);
  await expectStatus('por su asiento: ejercicio de la web (id propio) cerrado, no se anula',
    await patch('companies/c1/invoices/fAsiento', admin, anular()), S.DENIED);
  await expectStatus('cobrar una factura del ejercicio cerrado sí se puede (no es anular)',
    await patch('companies/c1/invoices/fCer', admin, { isPaid: bool(true), status: str('paid') }), S.OK);
  await expectStatus('ejercicio 2026 abierto: el admin anula',
    await patch('companies/c1/invoices/fAbi', admin, anular()), S.OK);
  await expectStatus('sin ejercicio para su año: no se bloquea',
    await patch('companies/c1/invoices/fSinEj', admin, anular()), S.OK);

  await seed('companies/c1/retentions', 'rCer', docEmitido({ fiscalYear: str('2025') }));
  await seed('companies/c1/retentions', 'rAbi', docEmitido({ fiscalYear: str('2026') }));
  await expectStatus('retención de un ejercicio cerrado: NO se anula',
    await patch('companies/c1/retentions/rCer', conta, anular()), S.DENIED);
  await expectStatus('retención del ejercicio abierto: sí',
    await patch('companies/c1/retentions/rAbi', conta, anular()), S.OK);
  await seed('companies/c1/debitNotes', 'dCer', docEmitido({ fiscalYear: str('2025') }));
  await seed('companies/c1/debitNotes', 'dAbi', docEmitido({ fiscalYear: str('2026') }));
  await expectStatus('nota de débito de un ejercicio cerrado: NO se anula',
    await patch('companies/c1/debitNotes/dCer', admin, anular()), S.DENIED);
  await expectStatus('nota de débito del ejercicio abierto: sí',
    await patch('companies/c1/debitNotes/dAbi', admin, anular()), S.OK);

  const cancelar = () => ({ status: str('cancelled'), isVoid: bool(true), voidedAt: ts(), updatedAt: ts(), updatedBy: str('adm') });
  await seed('companies/c1/purchases', 'pCer', { status: str('sent'), date: at('2025-06-01T17:00:00Z'), total: num(10) });
  // 2026-01-01 03:00 UTC es todavía 31/12/2025 en Ecuador: cuenta en 2025.
  await seed('companies/c1/purchases', 'pCerTz', { status: str('draft'),
    supplierInvoiceDate: at('2026-01-01T03:00:00Z'), date: at('2026-01-02T17:00:00Z'), total: num(10) });
  await seed('companies/c1/purchases', 'pAbi', { status: str('draft'), date: at('2026-03-01T17:00:00Z'), total: num(10) });
  await expectStatus('compra de un ejercicio cerrado: NO se cancela',
    await patch('companies/c1/purchases/pCer', admin, cancelar()), S.DENIED);
  await expectStatus('el año de la compra va en hora de Ecuador (31/12/2025 local)',
    await patch('companies/c1/purchases/pCerTz', conta, cancelar()), S.DENIED);
  await expectStatus('compra del ejercicio abierto: sí se cancela',
    await patch('companies/c1/purchases/pAbi', admin, cancelar()), S.OK);
  await expectStatus('editar una compra del ejercicio cerrado sin cancelarla, sí',
    await patch('companies/c1/purchases/pCer', admin, { notes: str('ok') }), S.OK);

  const anularAsiento = () => ({ status: str('cancelled'), cancelledAt: ts(), cancelledBy: str('t1'),
    cancelReason: str('Error'), updatedAt: ts(), updatedBy: str('t1') });
  await expectStatus('asiento contabilizado de un ejercicio cerrado: NO se anula',
    await patch('companies/c1/journal_entries/jeCer', conta, anularAsiento()), S.DENIED);
  await expectStatus('asiento del ejercicio abierto: sí se anula',
    await patch('companies/c1/journal_entries/jeAbi', conta, anularAsiento()), S.OK);

  // ── Retenciones recibidas de clientes (2026-10-08) ───────────────────────
  {
    const int = v => ({ integerValue: String(v) });
    const acc = (iva, renta, base, count, lastId) => ({ mapValue: { fields: {
      ivaCents: int(iva), rentaCents: int(renta), rentaBaseCents: int(base), count: int(count), lastId: str(lastId) } } });
    const facturaRR = (extra = {}) => ({ status: str('issued'), sriStatus: str('authorized'), isPaid: bool(false),
      isVoid: bool(false), fiscalYear: str('2026'), total: num(115), netAmount: num(100), vatAmount: num(15),
      seriesEstablishment: str('001'), seriesEmissionPoint: str('001'), ...extra });
    await seed('companies/c1/invoices', 'fRR', facturaRR());
    await seed('companies/c1/invoices', 'fRRpag', facturaRR({ isPaid: bool(true), status: str('paid') }));
    await seed('companies/c1/invoices', 'fRRnc', facturaRR({ isCreditNote: bool(true), documentType: str('creditNote') }));
    await seed('companies/c1/invoices', 'fRRpend', facturaRR({ sriStatus: str('pending') }));
    await seed('companies/c1/invoices', 'fRR25', facturaRR({ fiscalYear: str('2025') }));

    const rr = (invoiceId, iva, renta, base, extra = {}) => ({
      invoiceId: str(invoiceId), invoiceNumber: str('001-001-000000010'), number: str('001-001-000000123'),
      customerTaxId: str('1790011111001'), status: str('registered'), isVoid: bool(false),
      date: { timestampValue: '2026-10-08T17:00:00Z' }, fiscalYear: str('2026'),
      ivaCents: int(iva), rentaCents: int(renta), rentaBaseCents: int(base),
      lines: { arrayValue: { values: [] } }, ...extra });
    const alta = (auth, rid, invoiceId, ret, accumulated) => commitDocs(auth, [
      { path: `companies/c1/receivedRetentions/${rid}`, fields: ret, create: true },
      { path: `companies/c1/invoices/${invoiceId}`, fields: { receivedRetentions: accumulated }, mask: true },
    ]);

    await expectStatus('retención recibida: el vendedor la registra con el acumulado de la factura',
      await alta(seller, 'rr1', 'fRR', rr('fRR', 1050, 0, 0), acc(1050, 0, 0, 1, 'rr1')), S.OK);
    await expectStatus('el contador registra otra a la misma factura (se suma)',
      await alta(conta, 'rr2', 'fRR', rr('fRR', 0, 175, 10000), acc(1050, 175, 10000, 2, 'rr2')), S.OK);
    await expectStatus('la suma de IVA retenido no pasa del IVA de la factura (15,00)',
      await alta(admin, 'rr3', 'fRR', rr('fRR', 451, 0, 0), acc(1501, 175, 10000, 3, 'rr3')), S.DENIED);
    await expectStatus('ni la base de renta de la base de la factura (100,00)',
      await alta(admin, 'rr3', 'fRR', rr('fRR', 0, 1, 1), acc(1050, 176, 10001, 3, 'rr3')), S.DENIED);
    await expectStatus('el acumulado tiene que subir exactamente lo de la retención',
      await alta(admin, 'rr3', 'fRR', rr('fRR', 100, 0, 0), acc(1050, 175, 10000, 3, 'rr3')), S.DENIED);
    await expectStatus('ni con otro lastId',
      await alta(admin, 'rr3', 'fRR', rr('fRR', 100, 0, 0), acc(1150, 175, 10000, 3, 'otra')), S.DENIED);
    await expectStatus('la retención sola, sin el acumulado de la factura, no',
      await create('companies/c1/receivedRetentions', 'rr3', admin, rr('fRR', 100, 0, 0)), S.DENIED);
    await expectStatus('el acumulado solo, sin retención, no',
      await patch('companies/c1/invoices/fRR', admin, { receivedRetentions: acc(1150, 175, 10000, 3, 'rr9') }), S.DENIED);
    await expectStatus('el cajero no registra retenciones recibidas',
      await alta(cashier, 'rr3', 'fRR', rr('fRR', 100, 0, 0), acc(1150, 175, 10000, 3, 'rr3')), S.DENIED);
    await expectStatus('a una factura cobrada, sin afterPayment, no',
      await alta(admin, 'rr4', 'fRRpag', rr('fRRpag', 100, 0, 0), acc(100, 0, 0, 1, 'rr4')), S.DENIED);
    // Después del cobro (2026-10-14): afterPayment y postPaymentCents.
    const accPP = (iva, renta, base, count, lastId, pp) => ({ mapValue: { fields: {
      ivaCents: int(iva), rentaCents: int(renta), rentaBaseCents: int(base), count: int(count),
      lastId: str(lastId), postPaymentCents: int(pp) } } });
    const altaPag = (auth, rid, ret, accumulated) => commitDocs(auth, [
      { path: `companies/c1/receivedRetentions/${rid}`, fields: ret, create: true },
      { path: 'companies/c1/invoices/fRRpag', fields: { receivedRetentions: accumulated }, mask: true },
    ]);
    await expectStatus('a una factura cobrada con afterPayment, sin sumar postPaymentCents, no',
      await altaPag(admin, 'rrP1', rr('fRRpag', 100, 0, 0, { afterPayment: bool(true) }), accPP(100, 0, 0, 1, 'rrP1', 0)), S.DENIED);
    await expectStatus('afterPayment en una factura SIN cobrar, no',
      await alta(admin, 'rr4', 'fRR', rr('fRR', 1, 0, 0, { afterPayment: bool(true) }),
        accPP(1051, 175, 10000, 3, 'rr4', 1)), S.DENIED);
    await expectStatus('el vendedor registra una retención después del cobro (afterPayment + postPaymentCents)',
      await altaPag(seller, 'rrP1', rr('fRRpag', 100, 50, 1000, { afterPayment: bool(true) }), accPP(100, 50, 1000, 1, 'rrP1', 150)), S.OK);
    await expectStatus('y el contador la anula bajando también postPaymentCents',
      await commitDocs(conta, [
        { path: 'companies/c1/receivedRetentions/rrP1', fields: { status: str('void'), isVoid: bool(true), voidedAt: ts(),
          voidedBy: str('t1'), voidReason: str('Error'), updatedAt: ts(), updatedBy: str('t1') }, mask: true },
        { path: 'companies/c1/invoices/fRRpag', fields: { receivedRetentions: accPP(0, 0, 0, 0, 'rrP1', 0) }, mask: true },
      ]), S.OK);
    await expectStatus('ni a una nota de crédito',
      await alta(admin, 'rr4', 'fRRnc', rr('fRRnc', 100, 0, 0), acc(100, 0, 0, 1, 'rr4')), S.DENIED);
    await expectStatus('ni a una factura que el SRI no ha autorizado',
      await alta(admin, 'rr4', 'fRRpend', rr('fRRpend', 100, 0, 0), acc(100, 0, 0, 1, 'rr4')), S.DENIED);
    await expectStatus('ni con el asiento puesto desde el cliente',
      await alta(admin, 'rr4', 'fRR', rr('fRR', 100, 0, 0, { accountingEntryId: str('x') }), acc(1150, 175, 10000, 3, 'rr4')), S.DENIED);
    await expectStatus('ni con un año que no es el de su fecha',
      await alta(admin, 'rr4', 'fRR', rr('fRR', 100, 0, 0, { fiscalYear: str('2027') }), acc(1150, 175, 10000, 3, 'rr4')), S.DENIED);
    await expectStatus('ni renta retenida mayor que su base',
      await alta(admin, 'rr4', 'fRR', rr('fRR', 0, 50, 10), acc(1050, 225, 10010, 3, 'rr4')), S.DENIED);
    await expectStatus('ni con un número que no es 001-001-000000001',
      await alta(admin, 'rr4', 'fRR', rr('fRR', 100, 0, 0, { number: str('123') }), acc(1150, 175, 10000, 3, 'rr4')), S.DENIED);
    await expectStatus('ni en un ejercicio cerrado (2025)',
      await alta(admin, 'rr4', 'fRR25', rr('fRR25', 100, 0, 0, { date: { timestampValue: '2025-06-10T17:00:00Z' }, fiscalYear: str('2025') }),
        acc(100, 0, 0, 1, 'rr4')), S.DENIED);
    await expectStatus('el vendedor las lee', await req('companies/c1/receivedRetentions/rr1', seller), S.OK);
    await expectStatus('el cajero no', await req('companies/c1/receivedRetentions/rr1', cashier), S.DENIED);

    await expectStatus('una factura con retenciones recibidas vivas no se anula',
      await patch('companies/c1/invoices/fRR', admin, { status: str('void'), isVoid: bool(true), voidedAt: ts() }), S.DENIED);

    const anularRR = () => ({ status: str('void'), isVoid: bool(true), voidedAt: ts(), voidedBy: str('t1'),
      voidReason: str('Error'), updatedAt: ts(), updatedBy: str('t1') });
    const baja = (auth, rid, accumulated) => commitDocs(auth, [
      { path: `companies/c1/receivedRetentions/${rid}`, fields: anularRR(), mask: true },
      { path: 'companies/c1/invoices/fRR', fields: { receivedRetentions: accumulated }, mask: true },
    ]);
    await expectStatus('anular sin bajar el acumulado, no',
      await patch('companies/c1/receivedRetentions/rr2', conta, anularRR()), S.DENIED);
    await expectStatus('el vendedor no anula',
      await baja(seller, 'rr2', acc(1050, 0, 0, 1, 'rr2')), S.DENIED);
    await expectStatus('bajando otra cifra, no',
      await baja(conta, 'rr2', acc(1050, 100, 0, 1, 'rr2')), S.DENIED);
    await expectStatus('el contador anula y el acumulado baja lo suyo',
      await baja(conta, 'rr2', acc(1050, 0, 0, 1, 'rr2')), S.OK);
    await expectStatus('una anulada no se vuelve a anular (ni se baja dos veces)',
      await baja(admin, 'rr2', acc(1050, -175, -10000, 0, 'rr2')), S.DENIED);
    await expectStatus('el contador anota una observación',
      await patch('companies/c1/receivedRetentions/rr1', conta, { notes: str('Entregada en caja') }), S.OK);
    await expectStatus('el vendedor no',
      await patch('companies/c1/receivedRetentions/rr1', seller, { notes: str('x') }), S.DENIED);
    await expectStatus('ni se cambia el valor de una registrada',
      await patch('companies/c1/receivedRetentions/rr1', admin, { ivaCents: int(1) }), S.DENIED);
    await expectStatus('nadie la borra', await del('companies/c1/receivedRetentions/rr1', admin), S.DENIED);
    await expectStatus('con retenciones registradas, la factura se cobra igual',
      await patch('companies/c1/invoices/fRR', seller, { isPaid: bool(true), status: str('paid'), paidAt: ts() }), S.OK);

    // Ejercicio cerrado: una retención de 2025 registrada no se anula.
    await seed('companies/c1/invoices', 'fRRcer', facturaRR({ fiscalYear: str('2025'), receivedRetentions: acc(100, 0, 0, 1, 'rrCer') }));
    await seed('companies/c1/receivedRetentions', 'rrCer', rr('fRRcer', 100, 0, 0,
      { date: { timestampValue: '2025-06-10T17:00:00Z' }, fiscalYear: str('2025') }));
    await expectStatus('retención recibida de un ejercicio cerrado: NO se anula',
      await commitDocs(admin, [
        { path: 'companies/c1/receivedRetentions/rrCer', fields: anularRR(), mask: true },
        { path: 'companies/c1/invoices/fRRcer', fields: { receivedRetentions: acc(0, 0, 0, 0, 'rrCer') }, mask: true },
      ]), S.DENIED);
  }

  // ── Ajustes de borradores de declaraciones (2026-10-14) ──────────────────
  {
    const int = v => ({ integerValue: String(v) });
    const decl = (form, year, extra = {}) => ({ form: str(form), year: int(year),
      settings: { mapValue: { fields: { hasWorkers: { booleanValue: true }, rateBp: int(2500) } } },
      updatedBy: str('t1'), ...extra });
    await expectStatus('el contador guarda los ajustes del 101 de 2026',
      await create('companies/c1/tax_declarations', '101_2026', conta, decl('101', 2026)), S.OK);
    await expectStatus('y los vuelve a guardar',
      await patch('companies/c1/tax_declarations/101_2026', conta, decl('101', 2026)), S.OK);
    await expectStatus('el admin los lee', await req('companies/c1/tax_declarations/101_2026', admin), S.OK);
    await expectStatus('el vendedor no los lee', await req('companies/c1/tax_declarations/101_2026', seller), S.DENIED);
    await expectStatus('ni el cajero los escribe',
      await create('companies/c1/tax_declarations', '101_2027', cashier, decl('101', 2027, { updatedBy: str('caja') })), S.DENIED);
    await expectStatus('el id tiene que ser {form}_{año}',
      await create('companies/c1/tax_declarations', '101_2024', conta, decl('101', 2026)), S.DENIED);
    await expectStatus('ni un formulario que no existe',
      await create('companies/c1/tax_declarations', '999_2026', conta, decl('999', 2026)), S.DENIED);
    await expectStatus('ni con campos de más',
      await create('companies/c1/tax_declarations', '104_2026', conta, decl('104', 2026, { total: int(1) })), S.DENIED);
    await expectStatus('ni firmado por otro',
      await create('companies/c1/tax_declarations', '104_2026', conta, decl('104', 2026, { updatedBy: str('otro') })), S.DENIED);
    await expectStatus('ni en un ejercicio cerrado (2025)',
      await create('companies/c1/tax_declarations', '101_2025', admin, decl('101', 2025, { updatedBy: str('adm') })), S.DENIED);
    await expectStatus('nadie los borra', await del('companies/c1/tax_declarations/101_2026', admin), S.DENIED);
  }

  // ── Corregir y volver a emitir: anular una RECHAZADA por el SRI (2026-10-13) ──
  {
    const rech = (extra = {}) => ({ seriesEstablishment: str('001'), seriesEmissionPoint: str('001'),
      status: str('issued'), isVoid: bool(false), sriStatus: str('rejected'), fiscalYear: str('2026'),
      stockProcessed: bool(true), total: num(10), ...extra });
    const reemplazo = (uid, repl = 'nueva1', extra = {}) => ({ isVoid: bool(true), status: str('void'),
      voidedAt: ts(), voidedBy: str(uid), voidReason: str('Rechazada por el SRI: identificación del comprador'),
      replacedByInvoiceId: str(repl), replacedByNumber: str('001-001-000001861'),
      updatedAt: ts(), updatedBy: str(uid), ...extra });
    await seed('companies/c1/invoices', 'nueva1', { seriesEstablishment: str('001'), seriesEmissionPoint: str('001'),
      status: str('issued'), sriStatus: str('authorized'), total: num(10) });
    for (const id of ['rjV', 'rjK', 'rjK2', 'rjA', 'rjX1', 'rjX2', 'rjX3', 'rjX4', 'rjX5', 'rjX6', 'rjX7', 'rjX8', 'rjC'])
      await seed('companies/c1/invoices', id, rech());
    await seed('companies/c1/invoices', 'rjCer', rech({ fiscalYear: str('2025') }));
    await seed('companies/c1/invoices', 'rjYa', rech({ status: str('void'), isVoid: bool(true) }));
    await seed('companies/c1/invoices', 'autR', rech({ sriStatus: str('authorized') }));
    await seed('companies/c1/invoices', 'pendR', rech({ sriStatus: str('pending') }));

    await expectStatus('rechazada: el vendedor la anula al reemplazarla',
      await patch('companies/c1/invoices/rjV', seller, reemplazo('libre')), S.OK);
    await expectStatus('rechazada: el cajero la anula al reemplazarla',
      await patch('companies/c1/invoices/rjK', cashier, reemplazo('k1')), S.OK);
    await expectStatus('rechazada: el cajero de otro punto también (anular no es emitir)',
      await patch('companies/c1/invoices/rjK2', caja2, reemplazo('caja2')), S.OK);
    await expectStatus('rechazada: el admin también',
      await patch('companies/c1/invoices/rjA', admin, reemplazo('adm')), S.OK);
    await expectStatus('rechazada sin factura de reemplazo: NO',
      await patch('companies/c1/invoices/rjX1', seller, { isVoid: bool(true), status: str('void'), voidedAt: ts() }), S.DENIED);
    await expectStatus('rechazada con un reemplazo que no existe: NO',
      await patch('companies/c1/invoices/rjX2', seller, reemplazo('libre', 'noExiste')), S.DENIED);
    await expectStatus('rechazada reemplazada por sí misma: NO',
      await patch('companies/c1/invoices/rjX3', seller, reemplazo('libre', 'rjX3')), S.DENIED);
    await expectStatus('rechazada: tocar otro campo (total) NO',
      await patch('companies/c1/invoices/rjX4', seller, reemplazo('libre', 'nueva1', { total: num(1) })), S.DENIED);
    await expectStatus('rechazada: tocar sriStatus NO',
      await patch('companies/c1/invoices/rjX5', seller, reemplazo('libre', 'nueva1', { sriStatus: str('authorized') })), S.DENIED);
    await expectStatus('rechazada: firmar la anulación con otro usuario NO',
      await patch('companies/c1/invoices/rjX6', seller, reemplazo('otro')), S.DENIED);
    await expectStatus('rechazada: status void sin isVoid NO',
      await patch('companies/c1/invoices/rjX7', seller, reemplazo('libre', 'nueva1', { isVoid: bool(false) })), S.DENIED);
    await expectStatus('rechazada: isVoid sin status void NO',
      await patch('companies/c1/invoices/rjX8', seller, reemplazo('libre', 'nueva1', { status: str('issued') })), S.DENIED);
    await expectStatus('rechazada: el contador NO la anula',
      await patch('companies/c1/invoices/rjC', conta, reemplazo('t1')), S.DENIED);
    await expectStatus('rechazada de un ejercicio cerrado: NO',
      await patch('companies/c1/invoices/rjCer', seller, reemplazo('libre')), S.DENIED);
    await expectStatus('rechazada ya anulada: el vendedor no la reescribe',
      await patch('companies/c1/invoices/rjYa', seller, reemplazo('libre')), S.DENIED);
    await seed('companies/c1/invoices', 'vivaIsVoid', rech({ sriStatus: str('pending') }));
    await expectStatus('el vendedor NO anula con solo isVoid: true (antes pasaba)',
      await patch('companies/c1/invoices/vivaIsVoid', seller, { isVoid: bool(true) }), S.DENIED);
    await expectStatus('pendiente en el SRI: el vendedor NO la anula aunque haya reemplazo',
      await patch('companies/c1/invoices/pendR', seller, reemplazo('libre')), S.DENIED);
    await expectStatus('autorizada: el vendedor NO la anula aunque haya reemplazo',
      await patch('companies/c1/invoices/autR', seller, reemplazo('libre')), S.DENIED);
    await expectStatus('autorizada: el cajero tampoco',
      await patch('companies/c1/invoices/autR', cashier, reemplazo('k1')), S.DENIED);
    await expectStatus('autorizada: el admin sí la anula (como antes)',
      await patch('companies/c1/invoices/autR', admin, { status: str('void'), isVoid: bool(true), voidedAt: ts(), updatedBy: str('adm') }), S.OK);
  }

  // ── «Corregir cliente y reenviar» una factura en 'invalid_data' (2026-10-13) ──
  {
    const lectorIv = token({ uid: 'ro', role: 'read_only', companyId: 'c1' });
    const inval = (extra = {}) => ({ seriesEstablishment: str('001'), seriesEmissionPoint: str('001'),
      status: str('issued'), isVoid: bool(false), sriStatus: str('invalid_data'), fiscalYear: str('2026'),
      sriError: str('Identificación del comprador 01904349900011: El RUC debe tener 13 dígitos y terminar en 001 (tiene 14).'),
      customerName: str('WECONNECT CLIENTE'), customerTaxId: str('01904349900011'), customerTaxIdType: str('RUC'),
      number: num(1860), stockProcessed: bool(true), total: num(10), ...extra });
    // PATCH con máscara: los campos de `dels` van en la máscara y no en el
    // cuerpo, así que se BORRAN (como FieldValue.delete()).
    const fix = (path, auth, fields, dels = ['sriStatus', 'sriError']) =>
      req(`${path}?${[...Object.keys(fields), ...dels].map(k => `updateMask.fieldPaths=${k}`).join('&')}`, auth,
        { method: 'PATCH', body: JSON.stringify({ fields }) });
    const nuevo = (uid, extra = {}) => ({ customerTaxId: str('0190434990001'), customerName: str('WECONNECT CLIENTE S.A.'),
      customerEmail: str('pagos@cliente.ec'), customerId: str('p1'), updatedAt: ts(), updatedBy: str(uid), ...extra });
    for (const id of ['iv1', 'iv2', 'iv3', 'iv4', 'iv5', 'iv6', 'iv8', 'iv9', 'iv10', 'iv11', 'iv12', 'iv13', 'iv14', 'iv15', 'iv16', 'iv17'])
      await seed('companies/c1/invoices', id, inval());
    // Forma de RUC bien y dígito verificador mal: lo frena el servidor, no la regla.
    await seed('companies/c1/invoices', 'iv7', inval({ customerTaxId: str('1710034066001') }));
    await seed('companies/c1/invoices', 'ivCer', inval({ fiscalYear: str('2025') }));
    await seed('companies/c1/invoices', 'ivRej', inval({ sriStatus: str('rejected') }));
    await seed('companies/c1/invoices', 'ivVoid', inval({ status: str('void'), isVoid: bool(true) }));

    await expectStatus('invalid_data: el vendedor corrige el comprador y borra sriStatus/sriError',
      await fix('companies/c1/invoices/iv1', seller, nuevo('libre')), S.OK);
    await expectStatus('invalid_data: el cajero también',
      await fix('companies/c1/invoices/iv2', cashier, nuevo('k1')), S.OK);
    await expectStatus('invalid_data: el admin también, dejando sriStatus/sriError en null',
      await fix('companies/c1/invoices/iv3', admin, nuevo('adm', { sriStatus: { nullValue: null }, sriError: { nullValue: null } }), []), S.OK);
    await expectStatus('invalid_data: cédula con tipo CI',
      await fix('companies/c1/invoices/iv4', seller, nuevo('libre', { customerTaxId: str('1710034065'), customerTaxIdType: str('CI') })), S.OK);
    await expectStatus('invalid_data: pasaporte',
      await fix('companies/c1/invoices/iv5', seller, nuevo('libre', { customerTaxId: str('AB1234567'), customerTaxIdType: str('PASAPORTE') })), S.OK);
    await expectStatus('invalid_data: consumidor final',
      await fix('companies/c1/invoices/iv6', seller, nuevo('libre', { customerTaxId: str('9999999999999'), customerTaxIdType: str('CONSUMIDOR_FINAL') })), S.OK);
    await expectStatus('invalid_data: reintentar sin cambiar el comprador, con la forma bien (el servidor vuelve a validar)',
      await fix('companies/c1/invoices/iv7', seller, { updatedAt: ts(), updatedBy: str('libre') }), S.OK);
    await expectStatus('invalid_data: reintentar con el RUC de 14 dígitos sin corregirlo NO',
      await fix('companies/c1/invoices/iv8', seller, { updatedAt: ts(), updatedBy: str('libre') }), S.DENIED);
    await expectStatus('invalid_data: RUC de 14 dígitos otra vez NO',
      await fix('companies/c1/invoices/iv8', seller, nuevo('libre', { customerTaxId: str('01904349900011') })), S.DENIED);
    await expectStatus('invalid_data: cédula de 10 con tipo RUC NO',
      await fix('companies/c1/invoices/iv8', seller, nuevo('libre', { customerTaxId: str('1710034065') })), S.DENIED);
    await expectStatus('invalid_data: pasaporte de 21 caracteres NO',
      await fix('companies/c1/invoices/iv8', seller, nuevo('libre', { customerTaxId: str('A'.repeat(21)), customerTaxIdType: str('PASAPORTE') })), S.DENIED);
    await expectStatus('invalid_data: corregir sin borrar sriStatus NO',
      await fix('companies/c1/invoices/iv9', seller, nuevo('libre'), ['sriError']), S.DENIED);
    await expectStatus('invalid_data: marcarla autorizada NO',
      await fix('companies/c1/invoices/iv9', seller, nuevo('libre', { sriStatus: str('authorized') }), ['sriError']), S.DENIED);
    await expectStatus('invalid_data: tocar el total NO',
      await fix('companies/c1/invoices/iv10', seller, nuevo('libre', { total: num(1) })), S.DENIED);
    await expectStatus('invalid_data: tocar el número NO',
      await fix('companies/c1/invoices/iv10', seller, nuevo('libre', { number: num(1861) })), S.DENIED);
    await expectStatus('invalid_data: editar el total sin tocar sriStatus (regla general) NO',
      await patch('companies/c1/invoices/iv11', seller, { total: num(1), updatedAt: ts() }), S.DENIED);
    await expectStatus('invalid_data: el admin tampoco edita líneas/total',
      await patch('companies/c1/invoices/iv11', admin, { total: num(1), updatedAt: ts() }), S.DENIED);
    await expectStatus('invalid_data: cobrarla sí',
      await patch('companies/c1/invoices/iv12', seller, { isPaid: bool(true), paidAt: ts(), updatedAt: ts() }), S.OK);
    await expectStatus('invalid_data: pasarla a paid NO (onInvoiceEmit ya no la tomaría)',
      await patch('companies/c1/invoices/iv14', seller, { status: str('paid'), isPaid: bool(true), paidAt: ts() }), S.DENIED);
    await expectStatus('invalid_data: el admin la anula',
      await patch('companies/c1/invoices/iv13', admin, { status: str('void'), isVoid: bool(true), voidedAt: ts(), updatedAt: ts() }), S.OK);
    await expectStatus('invalid_data: el vendedor NO la anula',
      await patch('companies/c1/invoices/iv14', seller, { status: str('void'), isVoid: bool(true), voidedAt: ts() }), S.DENIED);
    await expectStatus('invalid_data: el contador NO corrige',
      await fix('companies/c1/invoices/iv15', conta, nuevo('t1')), S.DENIED);
    await expectStatus('invalid_data: el cajero de otro punto NO corrige',
      await fix('companies/c1/invoices/iv15', caja2, nuevo('caja2')), S.DENIED);
    await expectStatus('invalid_data: el lector NO corrige',
      await fix('companies/c1/invoices/iv15', lectorIv, nuevo('ro')), S.DENIED);
    await expectStatus('invalid_data de un ejercicio cerrado: NO',
      await fix('companies/c1/invoices/ivCer', seller, nuevo('libre')), S.DENIED);
    await expectStatus('invalid_data ya anulada: NO se reenvía',
      await fix('companies/c1/invoices/ivVoid', admin, nuevo('adm')), S.DENIED);
    // 'rejected' no cambia: su «reintentar» sigue por la regla general, como antes.
    await expectStatus('rechazada (rejected): la guarda de invalid_data no la toca (como antes)',
      await fix('companies/c1/invoices/ivRej', seller, nuevo('libre')), S.OK);
    await expectStatus('invalid_data: código explícito 04 con una cédula NO',
      await fix('companies/c1/invoices/iv16', seller, nuevo('libre', { customerTaxId: str('1710034065'),
        customerTaxIdType: str('CI'), customerIdentificationType: str('04') })), S.DENIED);
    await expectStatus('invalid_data: nombre vacío NO',
      await fix('companies/c1/invoices/iv17', seller, nuevo('libre', { customerName: str('') })), S.DENIED);
  }

  // ── Anticipos de clientes (2026-10-14) ───────────────────────────────────
  {
    const int = v => ({ integerValue: String(v) });
    const advAcc = (cents, count, lastId) => ({ mapValue: { fields: {
      cents: int(cents), count: int(count), lastId: str(lastId) } } });
    const facturaA = (extra = {}) => ({ status: str('issued'), sriStatus: str('authorized'), isPaid: bool(false),
      isVoid: bool(false), fiscalYear: str('2026'), total: num(115), netAmount: num(100), vatAmount: num(15),
      seriesEstablishment: str('001'), seriesEmissionPoint: str('001'), ...extra });
    await seed('companies/c1/advances', 'ant1', { number: str('ANT-2026-000001'), partyType: str('customer'),
      amountCents: int(10000), appliedCents: int(0), availableCents: int(10000), status: str('open') });
    await seed('companies/c1/advanceApplications', 'ap1', { advanceId: str('ant1'), targetId: str('fA1'),
      amountCents: int(5000), status: str('applied') });
    await seed('companies/c1/invoices', 'fA1', facturaA({ advancesApplied: advAcc(5000, 1, 'ap1') }));
    await seed('companies/c1/invoices', 'fA2', facturaA({ status: str('paid'), isPaid: bool(true),
      paidBy: str('advances'), advancesApplied: advAcc(11500, 1, 'ap2') }));
    await seed('companies/c1/invoices', 'fA3', facturaA());

    await expectStatus('anticipos: el contador los lee', await req('companies/c1/advances/ant1', conta), S.OK);
    await expectStatus('anticipos: el admin lee las aplicaciones', await req('companies/c1/advanceApplications/ap1', admin), S.OK);
    await expectStatus('anticipos: el vendedor NO los lee', await req('companies/c1/advances/ant1', seller), S.DENIED);
    await expectStatus('anticipos: el cajero NO lee las aplicaciones', await req('companies/c1/advanceApplications/ap1', cashier), S.DENIED);
    await expectStatus('anticipos: ni el admin los crea desde el cliente (solo callables)',
      await create('companies/c1/advances', 'ant2', admin, { partyType: str('customer'), amountCents: int(100) }), S.DENIED);
    await expectStatus('anticipos: ni el contador los edita',
      await patch('companies/c1/advances/ant1', conta, { appliedCents: int(0), availableCents: int(99999) }), S.DENIED);
    await expectStatus('anticipos: ni el admin los borra', await del('companies/c1/advances/ant1', admin), S.DENIED);
    await expectStatus('anticipos: ni se crean aplicaciones desde el cliente',
      await create('companies/c1/advanceApplications', 'ap9', admin, { advanceId: str('ant1'), amountCents: int(1) }), S.DENIED);
    await expectStatus('anticipos: ni la regla por defecto deja escribir (vendedor)',
      await create('companies/c1/advanceApplications', 'ap8', seller, { advanceId: str('ant1') }), S.DENIED);
    await expectStatus('anticipos: el acumulado de la factura no se toca desde el cliente',
      await patch('companies/c1/invoices/fA3', admin, { advancesApplied: advAcc(11500, 1, 'x') }), S.DENIED);
    await expectStatus('anticipos: ni paidBy',
      await patch('companies/c1/invoices/fA3', admin, { status: str('paid'), isPaid: bool(true), paidBy: str('advances') }), S.DENIED);
    await expectStatus('anticipos: una factura con anticipos aplicados NO se anula',
      await patch('companies/c1/invoices/fA1', admin, { status: str('void'), isVoid: bool(true), voidedAt: ts() }), S.DENIED);
    await expectStatus('anticipos: con anticipo parcial, el resto se cobra por banco',
      await patch('companies/c1/invoices/fA1', conta, { status: str('paid'), isPaid: bool(true),
        paidAt: ts(), paymentBankAccountId: str('b1') }), S.OK);
    await expectStatus('anticipos: una cobrada por anticipos NO se des-cobra desde el cliente',
      await patch('companies/c1/invoices/fA2', admin, { status: str('issued'), isPaid: bool(false) }), S.DENIED);
    await expectStatus('anticipos: ni se le pone un banco',
      await patch('companies/c1/invoices/fA2', admin, { paymentBankAccountId: str('b1') }), S.DENIED);
    await expectStatus('anticipos: sus notas sí',
      await patch('companies/c1/invoices/fA2', admin, { notes: str('ok') }), S.OK);

    // Anticipos a proveedores cruzados con compras (2026-11-13).
    await seed('companies/c1/purchases', 'pA1', { status: str('received'), isPaid: bool(false), total: num(115),
      advancesApplied: advAcc(5000, 1, 'apr1') });
    await seed('companies/c1/purchases', 'pA2', { status: str('paid'), isPaid: bool(true), total: num(115),
      paidBy: str('advances'), advancesApplied: advAcc(11500, 1, 'apr2') });
    await seed('companies/c1/purchases', 'pA3', { status: str('received'), isPaid: bool(false), total: num(115) });
    await expectStatus('anticipos a proveedores: ni el admin crea uno desde el cliente',
      await create('companies/c1/advances', 'apr9', admin, { partyType: str('supplier'), amountCents: int(100) }), S.DENIED);
    await expectStatus('anticipos a proveedores: el acumulado de la compra no se toca desde el cliente',
      await patch('companies/c1/purchases/pA3', admin, { advancesApplied: advAcc(11500, 1, 'x') }), S.DENIED);
    await expectStatus('anticipos a proveedores: una compra no nace con el acumulado',
      await create('companies/c1/purchases', 'pA9', admin, { status: str('draft'), total: num(10),
        advancesApplied: advAcc(1000, 1, 'x') }), S.DENIED);
    await expectStatus('anticipos a proveedores: con cruce parcial, el resto se paga por banco',
      await patch('companies/c1/purchases/pA1', conta, { status: str('paid'), isPaid: bool(true),
        paidAt: ts(), paymentBankAccountId: str('b1') }), S.OK);
    await expectStatus('anticipos a proveedores: una pagada con anticipos NO se des-paga desde el cliente',
      await patch('companies/c1/purchases/pA2', admin, { isPaid: bool(false) }), S.DENIED);
    await expectStatus('anticipos a proveedores: ni se le pone un banco',
      await patch('companies/c1/purchases/pA2', admin, { paymentBankAccountId: str('b1') }), S.DENIED);

    // Retención recibida con anticipos: retenido + anticipos ≤ total (115,00).
    const rrA = (invoiceId, iva, renta, base) => ({
      invoiceId: str(invoiceId), invoiceNumber: str('001-001-000000011'), number: str('001-001-000000124'),
      customerTaxId: str('1790011111001'), status: str('registered'), isVoid: bool(false),
      date: { timestampValue: '2026-10-08T17:00:00Z' }, fiscalYear: str('2026'),
      ivaCents: int(iva), rentaCents: int(renta), rentaBaseCents: int(base),
      lines: { arrayValue: { values: [] } } });
    const rrAcc = (iva, renta, base, count, lastId) => ({ mapValue: { fields: {
      ivaCents: int(iva), rentaCents: int(renta), rentaBaseCents: int(base), count: int(count), lastId: str(lastId) } } });
    await seed('companies/c1/invoices', 'fA4', facturaA({ advancesApplied: advAcc(10500, 1, 'ap4') }));
    const altaA = (rid, ret, acc) => commitDocs(admin, [
      { path: `companies/c1/receivedRetentions/${rid}`, fields: ret, create: true },
      { path: 'companies/c1/invoices/fA4', fields: { receivedRetentions: acc }, mask: true },
    ]);
    await expectStatus('anticipos: la retención recibida no pasa de total − anticipos',
      await altaA('rrA1', rrA('fA4', 1050, 0, 0), rrAcc(1050, 0, 0, 1, 'rrA1')), S.DENIED);
    await expectStatus('anticipos: dentro de lo que falta, sí',
      await altaA('rrA2', rrA('fA4', 1000, 0, 0), rrAcc(1000, 0, 0, 1, 'rrA2')), S.OK);
  }

  // ── Comprobantes de egreso y recibos de caja (2026-10-16) ────────────────
  {
    const int = v => ({ integerValue: String(v) });
    const cvAcc = (cents, count, lastId) => ({ mapValue: { fields: {
      cents: int(cents), count: int(count), lastId: str(lastId) } } });
    const facturaCV = (extra = {}) => ({ status: str('issued'), sriStatus: str('authorized'), isPaid: bool(false),
      isVoid: bool(false), fiscalYear: str('2026'), total: num(115),
      seriesEstablishment: str('001'), seriesEmissionPoint: str('001'), ...extra });
    await seed('companies/c1/cashVouchers', 'cv1', { number: str('CE-2026-000001'), kind: str('egreso'),
      totalCents: int(11500), status: str('posted'), isVoid: bool(false) });
    await seed('companies/c1/invoices', 'fCV1', facturaCV({ cashVouchersApplied: cvAcc(5000, 1, 'rc1') }));
    await seed('companies/c1/invoices', 'fCV2', facturaCV({ status: str('paid'), isPaid: bool(true), paidBy: str('cashVoucher'),
      paymentVoucherId: str('rc2'), paymentEntryId: str('je9'), paymentBankAccountId: str('b1'),
      cashVouchersApplied: cvAcc(11500, 1, 'rc2') }));
    await seed('companies/c1/invoices', 'fCV3', facturaCV());
    await seed('companies/c1/purchases', 'pCV1', { status: str('received'), isPaid: bool(false), total: num(115),
      cashVouchersApplied: cvAcc(5000, 1, 'cv1') });
    await seed('companies/c1/purchases', 'pCV2', { status: str('paid'), isPaid: bool(true), total: num(115),
      paidBy: str('cashVoucher'), paymentVoucherId: str('cv1'), paymentEntryId: str('je8'),
      paymentBankAccountId: str('b1'), cashVouchersApplied: cvAcc(11500, 1, 'cv1') });
    await seed('companies/c1/purchases', 'pCV3', { status: str('received'), isPaid: bool(false), total: num(115) });
    await seed('companies/c1/journal_entries', 'jeCV', { status: str('posted'), type: str('cash_voucher'), lines: linea(115) });

    await expectStatus('comprobantes: el contador los lee', await req('companies/c1/cashVouchers/cv1', conta), S.OK);
    await expectStatus('comprobantes: el admin los lee', await req('companies/c1/cashVouchers/cv1', admin), S.OK);
    await expectStatus('comprobantes: el vendedor NO los lee', await req('companies/c1/cashVouchers/cv1', seller), S.DENIED);
    await expectStatus('comprobantes: el cajero NO los lee', await req('companies/c1/cashVouchers/cv1', cashier), S.DENIED);
    await expectStatus('comprobantes: ni el admin los crea desde el cliente (solo callables)',
      await create('companies/c1/cashVouchers', 'cv2', admin, { kind: str('egreso'), totalCents: int(100) }), S.DENIED);
    await expectStatus('comprobantes: ni la regla por defecto deja escribir (vendedor)',
      await create('companies/c1/cashVouchers', 'cv3', seller, { kind: str('ingreso') }), S.DENIED);
    await expectStatus('comprobantes: ni el contador los anula a mano',
      await patch('companies/c1/cashVouchers/cv1', conta, { status: str('void'), isVoid: bool(true) }), S.DENIED);
    await expectStatus('comprobantes: ni el admin los borra', await del('companies/c1/cashVouchers/cv1', admin), S.DENIED);
    await expectStatus('comprobantes: su contador lo numera solo el servidor',
      await create('companies/c1/counters', 'cashVouchers', admin, { CE_2026: num(99) }), S.DENIED);
    await expectStatus('comprobantes: su asiento NO se anula suelto',
      await patch('companies/c1/journal_entries/jeCV', admin, {
        status: str('cancelled'), cancelledAt: ts(), cancelledBy: str('adm'),
        cancelReason: str('x'), updatedAt: ts(), updatedBy: str('adm') }), S.DENIED);

    // Facturas
    await expectStatus('recibos: el acumulado de la factura no se toca desde el cliente',
      await patch('companies/c1/invoices/fCV3', admin, { cashVouchersApplied: cvAcc(11500, 1, 'x') }), S.DENIED);
    await expectStatus('recibos: ni paymentVoucherId',
      await patch('companies/c1/invoices/fCV3', admin, { paymentVoucherId: str('x') }), S.DENIED);
    await expectStatus('recibos: ni paidBy cashVoucher',
      await patch('companies/c1/invoices/fCV3', admin, { status: str('paid'), isPaid: bool(true), paidBy: str('cashVoucher') }), S.DENIED);
    await expectStatus('recibos: sin recibos, se sigue cobrando a mano',
      await patch('companies/c1/invoices/fCV3', conta, { status: str('paid'), isPaid: bool(true),
        paidAt: ts(), paymentBankAccountId: str('b1') }), S.OK);
    await expectStatus('recibos: con un recibo parcial NO se cobra a mano el resto',
      await patch('companies/c1/invoices/fCV1', conta, { status: str('paid'), isPaid: bool(true),
        paidAt: ts(), paymentBankAccountId: str('b1') }), S.DENIED);
    await expectStatus('recibos: con recibos NO se anula',
      await patch('companies/c1/invoices/fCV1', admin, { status: str('void'), isVoid: bool(true), voidedAt: ts() }), S.DENIED);
    await expectStatus('recibos: una cobrada por recibo NO se des-cobra desde el cliente',
      await patch('companies/c1/invoices/fCV2', admin, { status: str('issued'), isPaid: bool(false) }), S.DENIED);
    await expectStatus('recibos: ni se le cambia el banco',
      await patch('companies/c1/invoices/fCV2', admin, { paymentBankAccountId: str('b2') }), S.DENIED);
    await expectStatus('recibos: ni se le borra el asiento del cobro',
      await patch('companies/c1/invoices/fCV2', admin, { paymentEntryId: str('') }), S.DENIED);
    await expectStatus('recibos: sus notas sí',
      await patch('companies/c1/invoices/fCV2', admin, { notes: str('ok') }), S.OK);

    // Compras
    await expectStatus('egresos: el acumulado de la compra no se toca desde el cliente',
      await patch('companies/c1/purchases/pCV3', admin, { cashVouchersApplied: cvAcc(11500, 1, 'x') }), S.DENIED);
    await expectStatus('egresos: ni paidBy / paymentVoucherId',
      await patch('companies/c1/purchases/pCV3', admin, { status: str('paid'), isPaid: bool(true),
        paidBy: str('cashVoucher'), paymentVoucherId: str('x') }), S.DENIED);
    await expectStatus('egresos: sin comprobantes, se sigue pagando a mano',
      await patch('companies/c1/purchases/pCV3', conta, { status: str('paid'), isPaid: bool(true),
        paidAt: ts(), paymentBankAccountId: str('b1') }), S.OK);
    await expectStatus('egresos: con un comprobante parcial NO se paga a mano el resto',
      await patch('companies/c1/purchases/pCV1', conta, { status: str('paid'), isPaid: bool(true),
        paidAt: ts(), paymentBankAccountId: str('b1') }), S.DENIED);
    await expectStatus('egresos: una pagada por comprobante NO se des-paga',
      await patch('companies/c1/purchases/pCV2', admin, { isPaid: bool(false) }), S.DENIED);
    await expectStatus('egresos: una compra NO nace con comprobantes',
      await create('companies/c1/purchases', 'pCV9', admin, { status: str('draft'), total: num(10),
        cashVouchersApplied: cvAcc(1, 1, 'x') }), S.DENIED);
    await expectStatus('egresos: ni nace con paidBy',
      await create('companies/c1/purchases', 'pCV8', admin, { status: str('draft'), total: num(10),
        paidBy: str('cashVoucher') }), S.DENIED);

    // Retención recibida sobre una factura sin cobrar con un recibo parcial:
    // retenido + recibos ≤ total (115,00).
    const rrCV = (invoiceId, iva) => ({
      invoiceId: str(invoiceId), invoiceNumber: str('001-001-000000031'), number: str('001-001-000000222'),
      customerTaxId: str('1790011111001'), status: str('registered'), isVoid: bool(false),
      date: { timestampValue: '2026-10-16T17:00:00Z' }, fiscalYear: str('2026'),
      ivaCents: int(0), rentaCents: int(iva), rentaBaseCents: int(10000),
      lines: { arrayValue: { values: [] } } });
    // En renta (base 100,00), para que no la frene el tope del IVA (15,00).
    const rrAccCV = (iva, lastId) => ({ mapValue: { fields: {
      ivaCents: int(0), rentaCents: int(iva), rentaBaseCents: int(10000), count: int(1), lastId: str(lastId) } } });
    await seed('companies/c1/invoices', 'fCV4', facturaCV({ netAmount: num(100), vatAmount: num(15),
      cashVouchersApplied: cvAcc(10000, 1, 'rc4') }));
    const altaCV = rid => commitDocs(admin, [
      { path: `companies/c1/receivedRetentions/${rid}`, fields: rrCV('fCV4', rid === 'rrCV1' ? 1501 : 1500), create: true },
      { path: 'companies/c1/invoices/fCV4', fields: { receivedRetentions: rrAccCV(rid === 'rrCV1' ? 1501 : 1500, rid) }, mask: true },
    ]);
    await expectStatus('recibos: la retención recibida no pasa de total − recibos de caja',
      await altaCV('rrCV1'), S.DENIED);
    await expectStatus('recibos: dentro de lo que falta, sí', await altaCV('rrCV2'), S.OK);
  }


  // ── el cajero anula facturas si su empresa lo permite (2026-10-28) ─────────
  {
    const aut = {
      seriesEstablishment: str('001'), seriesEmissionPoint: str('001'), status: str('issued'),
      isPaid: bool(false), sriStatus: str('authorized'), authorizationNumber: str('2810202601'),
      total: num(10), customerName: str('CLIENTE'),
    };
    for (const id of ['cv1', 'cv2', 'cv3', 'cv4']) await seed('companies/c1/invoices', id, aut);
    const anula = () => ({ status: str('void'), isVoid: bool(true), voidedAt: str('ahora'),
      updatedBy: str('k1'), updatedAt: str('ahora') });

    await expectStatus('cajero NO anula sin el permiso de la empresa',
      await patch('companies/c1/invoices/cv1', cashier, anula()), S.DENIED);
    await seed('companies/c1/settings', 'permissions', { cashierCanVoidInvoices: bool(false) });
    await expectStatus('cajero NO anula con el permiso apagado',
      await patch('companies/c1/invoices/cv1', cashier, anula()), S.DENIED);
    await expectStatus('el cajero NO enciende el permiso',
      await patch('companies/c1/settings/permissions', cashier, { cashierCanVoidInvoices: bool(true) }), S.DENIED);
    await expectStatus('el admin enciende el permiso',
      await patch('companies/c1/settings/permissions', admin, { cashierCanVoidInvoices: bool(true) }), S.OK);
    await expectStatus('con el permiso, el cajero anula una autorizada',
      await patch('companies/c1/invoices/cv1', cashier, anula()), S.OK);
    await expectStatus('con el permiso, el cajero NO la des-anula',
      await patch('companies/c1/invoices/cv1', cashier, { status: str('issued'), isVoid: bool(false) }), S.DENIED);
    await expectStatus('con el permiso, el cajero NO cambia el total al anular',
      await patch('companies/c1/invoices/cv2', cashier, { ...anula(), total: num(1) }), S.DENIED);
    await expectStatus('el permiso es del cajero: el vendedor sigue sin anular',
      await patch('companies/c1/invoices/cv3', seller, anula()), S.DENIED);
    await expectStatus('el cajero de otro punto NO anula (caja2 es del 002-001)',
      await patch('companies/c1/invoices/cv4', token({ uid: 'caja2', role: 'cashier', companyId: 'c1' }), anula()), S.DENIED);
  }

  // ── el contador anula facturas si su empresa lo permite (2026-10-29) ───────
  {
    const aut = {
      seriesEstablishment: str('001'), seriesEmissionPoint: str('002'), status: str('issued'),
      isPaid: bool(false), sriStatus: str('authorized'), authorizationNumber: str('2910202601'),
      total: num(10), customerName: str('CLIENTE'),
    };
    for (const id of ['ca1', 'ca2', 'ca3']) await seed('companies/c1/invoices', id, aut);
    const anula = () => ({ status: str('void'), isVoid: bool(true), voidedAt: str('ahora'),
      updatedBy: str('t1'), updatedAt: str('ahora') });

    await seed('companies/c1/settings', 'permissions', { cashierCanVoidInvoices: bool(true) });
    await expectStatus('contador NO anula sin su permiso (el del cajero no le vale)',
      await patch('companies/c1/invoices/ca1', conta, anula()), S.DENIED);
    await expectStatus('el contador NO enciende su permiso',
      await patch('companies/c1/settings/permissions', conta, { accountantCanVoidInvoices: bool(true) }), S.DENIED);
    await expectStatus('el admin enciende el permiso del contador',
      await patch('companies/c1/settings/permissions', admin, { accountantCanVoidInvoices: bool(true) }), S.OK);
    await expectStatus('con el permiso, el contador anula una autorizada de otro punto',
      await patch('companies/c1/invoices/ca1', conta, anula()), S.OK);
    await expectStatus('con el permiso, el contador NO la des-anula',
      await patch('companies/c1/invoices/ca1', conta, { status: str('issued'), isVoid: bool(false) }), S.DENIED);
    await expectStatus('con el permiso, el contador NO cambia el total al anular',
      await patch('companies/c1/invoices/ca2', conta, { ...anula(), total: num(1) }), S.DENIED);
    await expectStatus('con el permiso, el contador sigue sin editar la factura',
      await patch('companies/c1/invoices/ca3', conta, { customerName: str('OTRO') }), S.DENIED);
    await expectStatus('el permiso es del contador: el vendedor sigue sin anular',
      await patch('companies/c1/invoices/ca3', seller, anula()), S.DENIED);
  }

  // ── el contador emite notas de crédito si su empresa lo permite (2026-11-04) ─
  {
    const nc = () => ({ seriesEstablishment: str('001'), seriesEmissionPoint: str('001'), status: str('issued'),
      documentType: str('creditNote'), isCreditNote: bool(true), rectifiedInvoiceAuthNumber: str('0411202601'),
      total: num(10), customerName: str('CLIENTE'), source: str('conecta') });
    await seed('companies/c1/settings', 'permissions', { accountantCanVoidInvoices: bool(true) });
    await expectStatus('contador NO crea una NC sin su permiso (el de anular no le vale)',
      await create('companies/c1/invoices', 'cn1', conta, nc()), S.DENIED);
    await expectStatus('contador NO numera NC sin su permiso',
      await patch('companies/c1/counters/invoices', conta, { NC_001_001_2026: num(1) }), S.DENIED);
    await expectStatus('el contador NO enciende su permiso de NC',
      await patch('companies/c1/settings/permissions', conta, { accountantCanIssueCreditNotes: bool(true) }), S.DENIED);
    await expectStatus('el admin enciende el permiso de NC del contador',
      await patch('companies/c1/settings/permissions', admin, { accountantCanIssueCreditNotes: bool(true) }), S.OK);
    await expectStatus('con el permiso, el contador crea una NC',
      await create('companies/c1/invoices', 'cn2', conta, nc()), S.OK);
    await expectStatus('con el permiso, el contador numera su NC (una clave)',
      await patch('companies/c1/counters/invoices', conta, { NC_001_001_2026: num(2) }), S.OK);
    await expectStatus('con el permiso, el contador NO toca dos claves del contador',
      await patch('companies/c1/counters/invoices', conta, { NC_001_001_2026: num(3), FAC_001_001_2026: num(9) }), S.DENIED);
    await expectStatus('con el permiso, el contador NO crea una factura',
      await create('companies/c1/invoices', 'cn3', conta, { ...nc(), isCreditNote: bool(false), documentType: str('invoice') }), S.DENIED);
    await expectStatus('con el permiso, el contador NO crea una NC ya autorizada',
      await create('companies/c1/invoices', 'cn4', conta, { ...nc(), sriStatus: str('authorized') }), S.DENIED);
    await expectStatus('con el permiso, el contador NO crea una NC en borrador',
      await create('companies/c1/invoices', 'cn5', conta, { ...nc(), status: str('draft') }), S.DENIED);
    await expectStatus('el permiso es del contador: solo lectura sigue sin crear NC',
      await create('companies/c1/invoices', 'cn6', token({ uid: 'ro1', role: 'read_only', companyId: 'c1' }), nc()), S.DENIED);
  }

  // ── el contador da de alta clientes si su empresa le deja facturar (2026-11-19) ─
  {
    const persona = (roles) => ({ taxId: str('0102030405'), name: str('CLIENTE NUEVO'), roles: list(roles) });
    await seed('companies/c1/settings', 'permissions', { accountantCanIssueCreditNotes: bool(true) });
    await expectStatus('contador NO crea un cliente sin su permiso (el de NC no le vale)',
      await create('companies/c1/personas', 'cliF1', conta, persona(['customer'])), S.DENIED);
    await expectStatus('el contador NO enciende su permiso de facturar',
      await patch('companies/c1/settings/permissions', conta, { accountantCanIssueInvoices: bool(true) }), S.DENIED);
    await expectStatus('el admin enciende el permiso de facturar del contador',
      await patch('companies/c1/settings/permissions', admin, { accountantCanIssueInvoices: bool(true) }), S.OK);
    await expectStatus('con el permiso, el contador crea un cliente',
      await create('companies/c1/personas', 'cliF2', conta, persona(['customer'])), S.OK);
    await expectStatus('con el permiso, el contador NO crea un cliente-proveedor',
      await create('companies/c1/personas', 'cliF3', conta, persona(['customer', 'supplier'])), S.DENIED);
    await expectStatus('con el permiso, el contador NO crea un cliente con datos de nómina',
      await create('companies/c1/personas', 'cliF4', conta, {
        ...persona(['customer']), employeeData: { mapValue: { fields: { salary: { doubleValue: 500 } } } } }), S.DENIED);
    await expectStatus('con el permiso, el contador sigue sin editar la ficha de un cliente',
      await patch('companies/c1/personas/cliF2', conta, { name: str('OTRO NOMBRE') }), S.DENIED);
    await expectStatus('el permiso es del contador: solo lectura sigue sin crear clientes',
      await create('companies/c1/personas', 'cliF5', token({ uid: 'ro1', role: 'read_only', companyId: 'c1' }),
        persona(['customer'])), S.DENIED);
  }

  // ── nómina: la leen admin y contador, nadie la escribe (PLAN_NOMINA.md §6.3, E2) ─
  // Sueldos y roles: el vendedor, el cajero y solo lectura no los ven (D-N2), y
  // tampoco el super admin ni el admin del canal (sus tokens no llevan
  // companyId). Escribir es solo del servidor, ni el admin. Se prueba `get` y
  // `list` por separado en cada colección, y también que la regla por defecto
  // (la que deja escribir a admin, seller y cashier) no les aplique.
  {
    const lectura = token({ uid: 'ro2', role: 'read_only', companyId: 'c1' });
    const colecciones = ['payrollEmployees', 'payrollGroups', 'payrollNovelties', 'payrollPeriods',
      'payrollRuns', 'payslips', 'payrollBonusRuns', 'payrollLoans', 'payrollPayments', 'payrollAdvances', 'payrollVacations'];
    for (const c of colecciones) await seed(`companies/c1/${c}`, 'n1', { status: str('draft'), salaryCents: num(100000) });

    const leen = [['admin', admin], ['contador', conta]];
    const noLeen = [['vendedor', seller], ['cajero', cashier], ['solo lectura', lectura], ['super admin', superAdm],
      ['admin del canal', canal], ['admin de otra empresa', ajeno]];
    for (const c of colecciones) {
      for (const [quien, t] of leen) {
        await expectStatus(`${quien} lee ${c} (get)`, await req(`companies/c1/${c}/n1`, t), S.OK);
        await expectStatus(`${quien} lista ${c}`, await req(`companies/c1/${c}`, t), S.OK);
      }
      for (const [quien, t] of noLeen) {
        await expectStatus(`${quien} NO lee ${c} (get)`, await req(`companies/c1/${c}/n1`, t), S.DENIED);
        await expectStatus(`${quien} NO lista ${c}`, await req(`companies/c1/${c}`, t), S.DENIED);
      }
      for (const [quien, t] of [...leen, ['vendedor', seller], ['cajero', cashier], ['super admin', superAdm]]) {
        await expectStatus(`${quien} NO crea en ${c}`,
          await create(`companies/c1/${c}`, `x-${quien.replace(/\s/g, '')}`, t, { salaryCents: num(1) }), S.DENIED);
        await expectStatus(`${quien} NO edita ${c}`,
          await patch(`companies/c1/${c}/n1`, t, { salaryCents: num(1) }), S.DENIED);
        await expectStatus(`${quien} NO borra en ${c}`, await del(`companies/c1/${c}/n1`, t), S.DENIED);
      }
    }

    // Parámetros legales: de la plataforma, se leen con sesión y no se escriben.
    await seed('payrollParameters', '2026_v1', { year: num(2026), version: num(1), status: str('draft'), sbu: num(482) });
    await expectStatus('el contador lee los parámetros de nómina',
      await req('payrollParameters/2026_v1', conta), S.OK);
    await expectStatus('el vendedor también (no son datos de nadie)',
      await req('payrollParameters/2026_v1', seller), S.OK);
    await expectStatus('sin sesión NO se leen los parámetros',
      await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8181'}/v1/projects/${
        process.env.GCLOUD_PROJECT || 'demo-facturaec'}/databases/(default)/documents/payrollParameters/2026_v1`),
      S.DENIED);
    for (const [quien, t] of [['admin', admin], ['super admin', superAdm]]) {
      await expectStatus(`${quien} NO publica parámetros desde el navegador`,
        await patch('payrollParameters/2026_v1', t, { status: str('published') }), S.DENIED);
    }

    // «Clientes y proveedores» sigue funcionando: el vendedor edita una persona sin datos de nómina.
    await seed('companies/c1/personas', 'empN', { name: str('EMPLEADO'), roles: list(['employee']) });
    await expectStatus('el vendedor edita una persona empleada sin sueldo (E1 no rompe la ficha)',
      await patch('companies/c1/personas/empN', seller, { name: str('EMPLEADO DOS') }), S.OK);
  }

  // ── eliminar compras canceladas que no movieron nada (2026-11-26) ────────────
  {
    const cancelada = (extra = {}) => ({ status: str('cancelled'), isVoid: bool(true), stockProcessed: bool(false),
      isPaid: bool(false), total: num(10), ...extra });
    await seed('companies/c1/settings', 'permissions', {});
    await seed('companies/c1/purchases', 'delA', cancelada());
    await seed('companies/c1/purchases', 'delB', cancelada());
    await seed('companies/c1/purchases', 'delC', cancelada());
    await seed('companies/c1/purchases', 'delAnulada', cancelada({ accountingEntryId: str('je1'),
      reversalEntryId: str('je2'), voidReason: str('duplicada') }));
    await seed('companies/c1/purchases', 'delMotivo', cancelada({ voidReason: str('duplicada') }));
    await seed('companies/c1/purchases', 'delStock', cancelada({ stockProcessed: bool(true) }));
    await seed('companies/c1/purchases', 'delRet', cancelada({ retentionId: str('r1') }));
    await seed('companies/c1/purchases', 'delLiq', cancelada({ issuedByCompany: bool(true) }));
    await seed('companies/c1/purchases', 'delEnv', { status: str('sent'), total: num(10) });

    await expectStatus('el admin elimina una compra cancelada que no movió nada',
      await del('companies/c1/purchases/delA', admin), S.OK);
    await expectStatus('el contador NO elimina sin el permiso de su empresa',
      await del('companies/c1/purchases/delB', conta), S.DENIED);
    await expectStatus('el contador NO enciende el permiso de eliminar compras',
      await patch('companies/c1/settings/permissions', conta, { accountantCanDeletePurchases: bool(true) }), S.DENIED);
    await expectStatus('el admin enciende el permiso del contador',
      await patch('companies/c1/settings/permissions', admin, { accountantCanDeletePurchases: bool(true) }), S.OK);
    await expectStatus('con el permiso, el contador elimina una cancelada que no movió nada',
      await del('companies/c1/purchases/delB', conta), S.OK);
    await expectStatus('el permiso es del contador: el vendedor NO elimina',
      await del('companies/c1/purchases/delC', seller), S.DENIED);
    await expectStatus('el cajero NO elimina',
      await del('companies/c1/purchases/delC', cashier), S.DENIED);
    await expectStatus('el contador NO elimina una compra enviada (se cancela primero)',
      await del('companies/c1/purchases/delEnv', conta), S.DENIED);
    for (const [id, que] of [['delAnulada', 'anulada tras recibirla (con asiento y reversa)'],
      ['delMotivo', 'anulada con motivo'], ['delStock', 'que movió inventario'],
      ['delRet', 'con retención'], ['delLiq', 'que es una liquidación nuestra']]) {
      await expectStatus(`el admin NO elimina una cancelada ${que}`,
        await del(`companies/c1/purchases/${id}`, admin), S.DENIED);
    }
  }
  // ── inventario de Conectate (2026-12-23) ─────────────────────────────────────
  {
    const arr = vals => ({ arrayValue: { values: vals } });
    const map = fields => ({ mapValue: { fields } });
    const nul = { nullValue: null };
    const lector = token({ uid: 'ro', role: 'read_only', companyId: 'c1' });
    // Vendedor con solo el punto 002-001 (vende2 ya tiene también el 001-001).
    await seed('companies/c1/company-users', 'vende3', { platformRole: str('seller'), emissionPoints: list(['002-001']) });
    const vende3 = token({ uid: 'vende3', role: 'seller', companyId: 'c1' });

    // stock-documents: los aplica el admin en una transacción con el kardex.
    await seed('companies/c1/products', 'inv1', { sku: str('INV-1'), name: str('Tornillo'), stockQty: num(10), trackStock: bool(true) });
    await seed('companies/c1/products/inv1/stocks', 'BOD', { qty: num(10), available: num(10) });
    const linea = map({ productId: str('inv1'), qty: num(5), qtyBefore: num(10), qtyAfter: num(15), qtyDelta: num(5) });
    const stockDoc = (extra = {}) => ({ type: str('receipt'), number: str('ING-000001'), status: str('applied'),
      warehouseCode: str('BOD'), lines: arr([linea]), totalCost: num(5), ...extra });
    const aplicar = (auth, docId, extra = {}) => commitDocs(auth, [
      { path: 'companies/c1/counters/stockDocuments', fields: { receipt: num(1) }, mask: true },
      { path: 'companies/c1/products/inv1/stocks/BOD', fields: { qty: num(15), available: num(15) }, mask: true },
      { path: 'companies/c1/products/inv1', fields: { stockQty: num(15), stockAvailable: num(15) }, mask: true },
      { path: `companies/c1/stock-movements/mv-${docId}`, create: true,
        fields: { type: str('adjustment'), productId: str('inv1'), qtyDelta: num(5), sourceDocId: str(docId) } },
      { path: `companies/c1/stock-documents/${docId}`, create: true, fields: stockDoc(extra) },
    ]);
    await expectStatus('inventario: el admin aplica un ingreso (documento + kardex + contador en una transacción)',
      await aplicar(admin, 'sd1'), S.OK);
    await expectStatus('inventario: el cajero (sin permiso de inventario) NO aplica documentos de inventario',
      await aplicar(cashier, 'sd2'), S.DENIED);
    await expectStatus('inventario: el contador tampoco',
      await aplicar(conta, 'sd3'), S.DENIED);
    await expectStatus('inventario: el admin aplica una toma física',
      await create('companies/c1/stock-documents', 'sd4', admin, stockDoc({ type: str('physicalCount') })), S.OK);
    await expectStatus('inventario: un tipo que no existe, no',
      await create('companies/c1/stock-documents', 'sd5', admin, stockDoc({ type: str('transfer') })), S.DENIED);
    await expectStatus('inventario: un ingreso no nace en borrador (solo la toma física)',
      await create('companies/c1/stock-documents', 'sd6', admin, stockDoc({ status: str('draft') })), S.DENIED);
    await expectStatus('inventario: sin líneas en lista, no',
      await create('companies/c1/stock-documents', 'sd7', admin, stockDoc({ lines: str('x') })), S.DENIED);
    await expectStatus('inventario: aplicado no se edita, ni el admin',
      await patch('companies/c1/stock-documents/sd1', admin, { totalCost: num(1) }), S.DENIED);
    await expectStatus('inventario: aplicado no se borra, ni el admin',
      await del('companies/c1/stock-documents/sd1', admin), S.DENIED);
    await expectStatus('inventario: el vendedor lee los documentos',
      await req('companies/c1/stock-documents/sd1', seller), S.OK);
    await expectStatus('inventario: otra empresa no los lee',
      await req('companies/c1/stock-documents/sd1', ajeno), S.DENIED);
    await expectStatus('inventario: solo lectura NO sube counters/stockDocuments',
      await patch('companies/c1/counters/stockDocuments', lector, { receipt: num(99) }), S.DENIED);
    await expectStatus('inventario: el cajero tampoco',
      await patch('companies/c1/counters/stockDocuments', cashier, { issue: num(99) }), S.DENIED);
    await expectStatus('inventario: la regla por defecto ya no abre stock-documents al cajero',
      await create('companies/c1/stock-documents', 'sd8', cashier, stockDoc()), S.DENIED);

    // units: catálogo de unidades, id = código.
    const unidad = (code, extra = {}) => ({ code: str(code), name: str('Caja'), isActive: bool(true), ...extra });
    await expectStatus('unidades: el admin crea CAJA',
      await create('companies/c1/units', 'CAJA', admin, unidad('CAJA')), S.OK);
    await expectStatus('unidades: el vendedor crea KG',
      await create('companies/c1/units', 'KG', seller, unidad('KG')), S.OK);
    await expectStatus('unidades: la precarga en lote (UND, PAQ) del vendedor',
      await commitDocs(seller, [
        { path: 'companies/c1/units/UND', create: true, fields: unidad('UND') },
        { path: 'companies/c1/units/PAQ', create: true, fields: unidad('PAQ') },
      ]), S.OK);
    await expectStatus('unidades: el cajero NO crea',
      await create('companies/c1/units', 'LT', cashier, unidad('LT')), S.DENIED);
    await expectStatus('unidades: el contador NO crea',
      await create('companies/c1/units', 'GR', conta, unidad('GR')), S.DENIED);
    await expectStatus('unidades: el id tiene que ser el código',
      await create('companies/c1/units', 'MT', admin, unidad('M2')), S.DENIED);
    await expectStatus('unidades: código en minúsculas o de más de 8, no',
      await create('companies/c1/units', 'caja', admin, unidad('caja')), S.DENIED);
    await expectStatus('unidades: el vendedor renombra y desactiva',
      await patch('companies/c1/units/CAJA', seller, { name: str('Caja x12'), isActive: bool(false) }), S.OK);
    await expectStatus('unidades: el código no cambia',
      await patch('companies/c1/units/CAJA', admin, { code: str('CJ') }), S.DENIED);
    await expectStatus('unidades: el cajero NO edita',
      await patch('companies/c1/units/CAJA', cashier, { name: str('X') }), S.DENIED);
    await expectStatus('unidades: el cajero NO borra',
      await del('companies/c1/units/KG', cashier), S.DENIED);
    await expectStatus('unidades: el vendedor borra',
      await del('companies/c1/units/KG', seller), S.OK);
    await expectStatus('unidades: solo lectura las lee',
      await req('companies/c1/units/CAJA', lector), S.OK);
    await expectStatus('unidades: otra empresa no las lee',
      await req('companies/c1/units/CAJA', ajeno), S.DENIED);

    // sellers: vendedores (2026-12-29). Solo el admin escribe; no se borran.
    const vendedor = (extra = {}) => ({ name: str('ALICIA BERNAL'), taxIdType: str('CI'), taxId: str('1309886115'),
      isActive: bool(true), ownClientsOnly: bool(false), graceDays: num(0), functions: arr([str('Ventas')]), ...extra });
    await expectStatus('vendedores: el admin crea',
      await create('companies/c1/sellers', 'v1', admin, vendedor()), S.OK);
    await expectStatus('vendedores: el admin inactiva',
      await patch('companies/c1/sellers/v1', admin, { isActive: bool(false) }), S.OK);
    await expectStatus('vendedores: el vendedor NO crea',
      await create('companies/c1/sellers', 'v2', seller, vendedor()), S.DENIED);
    await expectStatus('vendedores: el contador NO edita',
      await patch('companies/c1/sellers/v1', conta, { name: str('X') }), S.DENIED);
    await expectStatus('vendedores: sin nombre, no',
      await create('companies/c1/sellers', 'v3', admin, vendedor({ name: str('') })), S.DENIED);
    await expectStatus('vendedores: días de gracia negativos, no',
      await create('companies/c1/sellers', 'v4', admin, vendedor({ graceDays: num(-1) })), S.DENIED);
    await expectStatus('vendedores: no se borran, ni el admin',
      await del('companies/c1/sellers/v1', admin), S.DENIED);
    await expectStatus('vendedores: el cajero los lee',
      await req('companies/c1/sellers/v1', cashier), S.OK);
    await expectStatus('vendedores: otra empresa no los lee',
      await req('companies/c1/sellers/v1', ajeno), S.DENIED);

    // customerGroups: grupos de clientes (2026-12-29). Solo el admin escribe.
    const grupo = (extra = {}) => ({ name: str('MAYORISTA'), description: str('Mayoristas'), priceList: num(2),
      accountCode: str('1.1.2.01.01.'), accountName: str('Clientes'), defaultPosCustomer: bool(false), ...extra });
    await expectStatus('grupos de clientes: el admin crea',
      await create('companies/c1/customerGroups', 'g1', admin, grupo()), S.OK);
    await expectStatus('grupos de clientes: el admin modifica',
      await patch('companies/c1/customerGroups/g1', admin, { defaultPosCustomer: bool(true) }), S.OK);
    await expectStatus('grupos de clientes: el vendedor NO crea',
      await create('companies/c1/customerGroups', 'g2', seller, grupo()), S.DENIED);
    await expectStatus('grupos de clientes: el contador NO edita',
      await patch('companies/c1/customerGroups/g1', conta, { name: str('X') }), S.DENIED);
    await expectStatus('grupos de clientes: sin nombre, no',
      await create('companies/c1/customerGroups', 'g3', admin, grupo({ name: str('') })), S.DENIED);
    await expectStatus('grupos de clientes: lista de precios 5, no',
      await create('companies/c1/customerGroups', 'g4', admin, grupo({ priceList: num(5) })), S.DENIED);
    await expectStatus('grupos de clientes: el cajero los lee',
      await req('companies/c1/customerGroups/g1', cashier), S.OK);
    await expectStatus('grupos de clientes: otra empresa no los lee',
      await req('companies/c1/customerGroups/g1', ajeno), S.DENIED);
    await expectStatus('grupos de clientes: el contador NO borra',
      await del('companies/c1/customerGroups/g1', conta), S.DENIED);
    await expectStatus('grupos de clientes: el admin borra',
      await del('companies/c1/customerGroups/g1', admin), S.OK);

    // receivedCheques: cheques de clientes (2026-12-31). Solo control.
    const cheque = (extra = {}) => ({ bankName: str('Pichincha'), chequeNumber: str('000123'), numberKey: str('123'),
      chequeDate: { timestampValue: '2027-01-15T05:00:00Z' }, amountCents: num(12550), customerId: str('p1'),
      customerName: str('ANA PEREZ'), customerTaxId: str('0912345678'), invoiceId: str(''), invoiceNumber: str(''),
      status: str('pending'), notes: str(''), ...extra });
    await expectStatus('cheques: el cajero registra',
      await create('companies/c1/receivedCheques', 'q1', cashier, cheque()), S.OK);
    await expectStatus('cheques: el vendedor registra',
      await create('companies/c1/receivedCheques', 'q2', seller, cheque()), S.OK);
    await expectStatus('cheques: el contador registra',
      await create('companies/c1/receivedCheques', 'q3', conta, cheque()), S.OK);
    await expectStatus('cheques: el cajero cambia el estado',
      await patch('companies/c1/receivedCheques/q1', cashier, { status: str('deposited') }), S.OK);
    await expectStatus('cheques: un estado que no existe, no',
      await patch('companies/c1/receivedCheques/q1', admin, { status: str('x') }), S.DENIED);
    await expectStatus('cheques: sin banco, no',
      await create('companies/c1/receivedCheques', 'q4', admin, cheque({ bankName: str('') })), S.DENIED);
    await expectStatus('cheques: sin fecha, no',
      await create('companies/c1/receivedCheques', 'q5', admin, cheque({ chequeDate: { nullValue: null } })), S.DENIED);
    await expectStatus('cheques: valor cero, no',
      await create('companies/c1/receivedCheques', 'q6', admin, cheque({ amountCents: num(0) })), S.DENIED);
    await expectStatus('cheques: solo lectura los lee',
      await req('companies/c1/receivedCheques/q1', lector), S.OK);
    await expectStatus('cheques: solo lectura NO registra',
      await create('companies/c1/receivedCheques', 'q7', lector, cheque()), S.DENIED);
    await expectStatus('cheques: otra empresa no los lee',
      await req('companies/c1/receivedCheques/q1', ajeno), S.DENIED);
    await expectStatus('cheques: otra empresa no registra',
      await create('companies/c1/receivedCheques', 'q8', ajeno, cheque()), S.DENIED);
    await expectStatus('cheques: el cajero NO borra',
      await del('companies/c1/receivedCheques/q1', cashier), S.DENIED);
    await expectStatus('cheques: el vendedor NO borra',
      await del('companies/c1/receivedCheques/q1', seller), S.DENIED);
    await expectStatus('cheques: el contador borra',
      await del('companies/c1/receivedCheques/q3', conta), S.OK);
    await expectStatus('cheques: el admin borra',
      await del('companies/c1/receivedCheques/q1', admin), S.OK);

    // price-changes: registro de cambios masivos de precio.
    const cambio = { kind: str('percent'), value: num(10), count: num(1), itemsTruncated: bool(false),
      items: arr([map({ productId: str('inv1'), before: num(10), after: num(11) })]) };
    await expectStatus('precios: el vendedor registra un cambio masivo',
      await create('companies/c1/price-changes', 'pc1', seller, cambio), S.OK);
    await expectStatus('precios: el admin también',
      await create('companies/c1/price-changes', 'pc2', admin, cambio), S.OK);
    await expectStatus('precios: el cajero NO',
      await create('companies/c1/price-changes', 'pc3', cashier, cambio), S.DENIED);
    await expectStatus('precios: el contador NO',
      await create('companies/c1/price-changes', 'pc4', conta, cambio), S.DENIED);
    await expectStatus('precios: el registro no se edita',
      await patch('companies/c1/price-changes/pc1', admin, { count: num(0) }), S.DENIED);
    await expectStatus('precios: ni se borra',
      await del('companies/c1/price-changes/pc1', admin), S.DENIED);
    await expectStatus('precios: el vendedor lo lee',
      await req('companies/c1/price-changes/pc1', seller), S.OK);

    // products: combos y unidades.
    const combo = (extra = {}) => ({ sku: str('CMB-1'), name: str('Combo'), type: str('product'), isCombo: bool(true),
      trackStock: bool(false), noStock: bool(true),
      comboItems: arr([map({ productId: str('inv1'), sku: str('INV-1'), name: str('Tornillo'), qty: num(2) })]), ...extra });
    await expectStatus('combos: el vendedor crea un combo',
      await create('companies/c1/products', 'cmb1', seller, combo()), S.OK);
    await expectStatus('combos: el admin lo desactiva (solo isActive)',
      await patch('companies/c1/products/cmb1', admin, { isActive: bool(false) }), S.OK);
    await expectStatus('combos: un combo con control de stock, no',
      await create('companies/c1/products', 'cmb2', admin, combo({ trackStock: bool(true) })), S.DENIED);
    await expectStatus('combos: un combo sin noStock, no',
      await create('companies/c1/products', 'cmb3', admin, combo({ noStock: bool(false) })), S.DENIED);
    await expectStatus('combos: sin componentes, no',
      await create('companies/c1/products', 'cmb4', admin, combo({ comboItems: arr([]) })), S.DENIED);
    await expectStatus('combos: más de 50 componentes, no',
      await create('companies/c1/products', 'cmb5', admin, combo({
        comboItems: arr(Array.from({ length: 51 }, (_, i) => map({ productId: str(`p${i}`), qty: num(1) }))) })), S.DENIED);
    await expectStatus('combos: no se le activa el stock después',
      await patch('companies/c1/products/cmb1', seller, { trackStock: bool(true) }), S.DENIED);
    await expectStatus('combos: el cajero NO edita un combo',
      await patch('companies/c1/products/cmb1', cashier, { isActive: bool(true) }), S.DENIED);
    await expectStatus('unidades en el artículo: el vendedor guarda las de venta y compra',
      await patch('companies/c1/products/inv1', seller, { saleUnitCode: str('UND'), saleUnitName: str('Unidad'),
        purchaseUnitCode: str('CAJA'), purchaseUnitName: str('Caja'), purchaseUnitFactor: num(12) }), S.OK);
    await expectStatus('cambio de precio: el vendedor sube salePrice de un artículo',
      await patch('companies/c1/products/inv1', seller, { salePrice: num(11) }), S.OK);
    await expectStatus('un artículo normal sigue sin exigir nada de combos',
      await create('companies/c1/products', 'inv2', admin, { sku: str('INV-2'), name: str('Tuerca'), trackStock: bool(true) }), S.OK);

    // waybills: guías de remisión.
    const guia = (estab = '001', extra = {}) => ({ seriesEstablishment: str(estab), seriesEmissionPoint: str('001'),
      seriesCode: str(`${estab}-001`), fiscalYear: str('2026'), status: str('draft'), isVoid: bool(false),
      dirPartida: str('Av. Solano'), placa: str('ABC1234'), source: str('conecta'),
      destinatarios: arr([map({ id: str('d1'), razonSocialDestinatario: str('CLIENTE'), motivoTraslado: str('Venta') })]),
      ...extra });
    await expectStatus('guías: el vendedor crea un borrador',
      await create('companies/c1/waybills', 'g1', seller, guia()), S.OK);
    await expectStatus('guías: el contador crea un borrador',
      await create('companies/c1/waybills', 'g2', conta, guia()), S.OK);
    await expectStatus('guías: el admin crea un borrador',
      await create('companies/c1/waybills', 'g3', admin, guia()), S.OK);
    await expectStatus('guías: el cajero NO',
      await create('companies/c1/waybills', 'g4', cashier, guia()), S.DENIED);
    await expectStatus('guías: solo lectura NO',
      await create('companies/c1/waybills', 'g5', lector, guia()), S.DENIED);
    await expectStatus('guías: otra empresa NO',
      await create('companies/c1/waybills', 'g6', ajeno, guia()), S.DENIED);
    await expectStatus('guías: no nace emitida',
      await create('companies/c1/waybills', 'g7', admin, guia('001', { status: str('issued') })), S.DENIED);
    await expectStatus('guías: no nace con número',
      await create('companies/c1/waybills', 'g8', admin, guia('001', { fullNumber: str('001-001-000000001') })), S.DENIED);
    await expectStatus('guías: no nace autorizada por el SRI',
      await create('companies/c1/waybills', 'g9', admin, guia('001', { sriStatus: str('authorized') })), S.DENIED);
    await expectStatus('guías: no nace con clave de acceso',
      await create('companies/c1/waybills', 'g10', admin, guia('001', { accessKey: str('123') })), S.DENIED);
    await expectStatus('guías: no nace anulada',
      await create('companies/c1/waybills', 'g11', admin, guia('001', { isVoid: bool(true) })), S.DENIED);
    await expectStatus('guías: ni con el companyId de otra empresa',
      await create('companies/c1/waybills', 'g12', admin, guia('001', { companyId: str('c2') })), S.DENIED);
    await expectStatus('guías: vendedor del punto 002-001 NO crea desde la 001',
      await create('companies/c1/waybills', 'g13', vende3, guia('001')), S.DENIED);
    await expectStatus('guías: vendedor del punto 002-001 sí desde la 002',
      await create('companies/c1/waybills', 'g14', vende3, guia('002')), S.OK);
    await expectStatus('guías: el vendedor edita su borrador',
      await patch('companies/c1/waybills/g1', seller, { placa: str('XYZ9876'), updatedBy: str('libre') }), S.OK);
    await expectStatus('guías: el borrador no se pasa a emitida desde el cliente',
      await patch('companies/c1/waybills/g1', seller, { status: str('issued') }), S.DENIED);
    await expectStatus('guías: ni se le pone número',
      await patch('companies/c1/waybills/g1', admin, { number: str('000000001') }), S.DENIED);
    await expectStatus('guías: ni sriStatus',
      await patch('companies/c1/waybills/g1', admin, { sriStatus: str('authorized') }), S.DENIED);
    await expectStatus('guías: el cajero NO edita un borrador',
      await patch('companies/c1/waybills/g1', cashier, { placa: str('X') }), S.DENIED);

    await seed('companies/c1/waybills', 'gEmi', { ...guia(), status: str('issued'), fullNumber: str('001-001-000000001'), sriStatus: str('processing') });
    await seed('companies/c1/waybills', 'gRech', { ...guia(), status: str('issued'), fullNumber: str('001-001-000000002'),
      sriStatus: str('rejected'), sriError: str('ERROR 35') });
    await seed('companies/c1/waybills', 'gAut', { ...guia(), status: str('issued'), fullNumber: str('001-001-000000003'),
      sriStatus: str('authorized'), authorizationNumber: str('999') });
    await expectStatus('guías: una emitida no se edita',
      await patch('companies/c1/waybills/gEmi', admin, { placa: str('OTRA') }), S.DENIED);
    await expectStatus('guías: una emitida no vuelve a borrador',
      await patch('companies/c1/waybills/gEmi', admin, { status: str('draft') }), S.DENIED);
    await expectStatus('guías: una emitida no se borra',
      await del('companies/c1/waybills/gEmi', admin), S.DENIED);
    await expectStatus('guías: una autorizada no se edita',
      await patch('companies/c1/waybills/gAut', admin, { placa: str('OTRA') }), S.DENIED);
    await expectStatus('guías: una autorizada no se «reintenta»',
      await patch('companies/c1/waybills/gAut', admin, { sriStatus: nul, sriError: nul }), S.DENIED);
    await expectStatus('guías: una en proceso no se «reintenta»',
      await patch('companies/c1/waybills/gEmi', admin, { sriStatus: nul }), S.DENIED);
    await expectStatus('guías: reintentar una rechazada sin cambiar nada más, no',
      await patch('companies/c1/waybills/gRech', seller, { sriStatus: nul, sriError: nul, placa: str('OTRA') }), S.DENIED);
    await expectStatus('guías: el cajero NO reintenta',
      await patch('companies/c1/waybills/gRech', cashier, { sriStatus: nul, sriError: nul }), S.DENIED);
    await expectStatus('guías: el vendedor reintenta una rechazada (borra sriStatus y sriError)',
      await req('companies/c1/waybills/gRech?updateMask.fieldPaths=sriStatus&updateMask.fieldPaths=sriError'
        + '&updateMask.fieldPaths=updatedBy', seller,
        { method: 'PATCH', body: JSON.stringify({ fields: { updatedBy: str('libre') } }) }), S.OK);

    await expectStatus('guías: el vendedor del punto 002-001 NO borra un borrador de la 001',
      await del('companies/c1/waybills/g3', vende3), S.DENIED);
    await expectStatus('guías: el cajero NO borra un borrador',
      await del('companies/c1/waybills/g3', cashier), S.DENIED);
    await expectStatus('guías: el vendedor borra un borrador',
      await del('companies/c1/waybills/g1', seller), S.OK);
    await expectStatus('guías: el contador lee',
      await req('companies/c1/waybills/gAut', conta), S.OK);
    await expectStatus('guías: el cajero NO lee (como los demás comprobantes fiscales)',
      await req('companies/c1/waybills/gAut', cashier), S.DENIED);
    await expectStatus('guías: otra empresa NO lee',
      await req('companies/c1/waybills/gAut', ajeno), S.DENIED);
    await expectStatus('guías: counters/waybills lo numera solo el servidor',
      await patch('companies/c1/counters/waybills', admin, { n_001_001_2026: num(1) }), S.DENIED);

    // ── inventario, ola 3 (2026-12-23): transiciones de Conectate ─────────────
    const ts = { timestampValue: new Date().toISOString() };
    const int = v => ({ integerValue: String(v) });
    const lineas = n => arr(Array.from({ length: n }, (_, i) => map({ productId: str(`p${i}`), qtyDelta: num(1) })));

    // stock-documents: «Editar datos» (notas, motivo, adjuntos) en un aplicado.
    const adjunto = i => map({ name: str(`f${i}.pdf`), path: str(`companies/c1/stock-documents/sd1/${i}_f.pdf`) });
    await expectStatus('inventario: el admin edita notas y motivo de un aplicado',
      await patch('companies/c1/stock-documents/sd1', admin, { notes: str('Revisado'), reason: str('Compra local'), updatedBy: str('adm') }), S.OK);
    await expectStatus('inventario: el admin le pone 2 adjuntos',
      await patch('companies/c1/stock-documents/sd1', admin, { attachments: arr([adjunto(1), adjunto(2)]) }), S.OK);
    await expectStatus('inventario: más de 10 adjuntos, no',
      await patch('companies/c1/stock-documents/sd1', admin, { attachments: arr(Array.from({ length: 11 }, (_, i) => adjunto(i))) }), S.DENIED);
    await expectStatus('inventario: el cajero (sin permiso) NO edita las notas',
      await patch('companies/c1/stock-documents/sd1', cashier, { notes: str('x') }), S.DENIED);
    await expectStatus('inventario: editar datos y de paso la bodega, no',
      await patch('companies/c1/stock-documents/sd1', admin, { notes: str('x'), warehouseCode: str('OTRA') }), S.DENIED);
    await expectStatus('inventario: journalEntryId lo escribe solo el servidor',
      await patch('companies/c1/stock-documents/sd1', admin, { journalEntryId: str('je1') }), S.DENIED);
    await expectStatus('inventario: accountingError tampoco desde el cliente',
      await patch('companies/c1/stock-documents/sd1', admin, { accountingError: str('x') }), S.DENIED);
    await expectStatus('inventario: no se crea con journalEntryId',
      await create('companies/c1/stock-documents', 'sd9', admin, stockDoc({ journalEntryId: str('je1') })), S.DENIED);
    await expectStatus('inventario: aplicado con 151 líneas, no',
      await create('companies/c1/stock-documents', 'sd10', admin, stockDoc({ lines: lineas(151) })), S.DENIED);
    await expectStatus('inventario: aplicado con 150 líneas, sí',
      await create('companies/c1/stock-documents', 'sd11', admin, stockDoc({ lines: lineas(150) })), S.OK);

    // Anular un aplicado: la transacción completa de voidStockDocument.
    await aplicar(admin, 'sdv');
    const anular = (auth, docId, extra = {}) => commitDocs(auth, [
      { path: 'companies/c1/products/inv1/stocks/BOD', fields: { qty: num(10), available: num(10) }, mask: true },
      { path: 'companies/c1/products/inv1', fields: { stockQty: num(10), stockAvailable: num(10) }, mask: true },
      { path: `companies/c1/stock-movements/rv-${docId}-${Math.random().toString(36).slice(2)}`, create: true,
        fields: { type: str('adjustment'), productId: str('inv1'), qtyDelta: num(-5), sourceDocId: str(docId), isReversal: bool(true) } },
      { path: `companies/c1/stock-documents/${docId}`, mask: true, fields: { status: str('void'), voidedAt: ts,
        voidedBy: str('adm'), voidedByName: str('Admin'), voidReason: str('Error de digitación'), ...extra } },
    ]);
    await expectStatus('inventario: el vendedor NO anula',
      await anular(seller, 'sdv'), S.DENIED);
    await expectStatus('inventario: anular sin motivo, no',
      await anular(admin, 'sdv', { voidReason: str('  ') }), S.DENIED);
    await expectStatus('inventario: anular a nombre de otro (voidedBy), no',
      await anular(admin, 'sdv', { voidedBy: str('otro') }), S.DENIED);
    await expectStatus('inventario: anular y cambiar las líneas, no',
      await anular(admin, 'sdv', { lines: arr([]) }), S.DENIED);
    await expectStatus('inventario: el admin anula un aplicado (movimientos inversos + documento en una transacción)',
      await anular(admin, 'sdv'), S.OK);
    // (Con otro motivo: repetir la misma escritura no cambia el documento.)
    await expectStatus('inventario: un anulado no se vuelve a anular',
      await anular(admin, 'sdv', { voidReason: str('Otra vez') }), S.DENIED);
    await expectStatus('inventario: un anulado no vuelve a aplicado',
      await patch('companies/c1/stock-documents/sdv', admin, { status: str('applied') }), S.DENIED);
    await expectStatus('inventario: un anulado no se borra',
      await del('companies/c1/stock-documents/sdv', admin), S.DENIED);

    // Toma física en borrador: CountRepository.saveDraft (nueva) numera en la misma transacción.
    const contado = (pid, c) => map({ productId: str(pid), sku: str('INV-1'), name: str('Tornillo'), counted: num(c), system: num(10), unitCost: num(1) });
    const borrador = (extra = {}) => ({ type: str('physicalCount'), number: str('TF-000001'), status: str('draft'),
      quick: bool(false), warehouseCode: str('BOD'), warehouseName: str('Bodega'), reason: str('Toma física de inventario'),
      countedLines: arr([contado('inv1', 12)]), lines: arr([]), totalCost: num(0), createdBy: str('adm'), ...extra });
    const guardarToma = (auth, docId, extra = {}) => commitDocs(auth, [
      { path: 'companies/c1/counters/stockDocuments', fields: { physicalCount: num(1) }, mask: true },
      { path: `companies/c1/stock-documents/${docId}`, create: true, fields: borrador(extra) },
    ]);
    await expectStatus('toma física: el admin la guarda en borrador (con el contador)',
      await guardarToma(admin, 'tf1'), S.OK);
    await expectStatus('toma física: el cajero (sin permiso) NO',
      await guardarToma(cashier, 'tf9'), S.DENIED);
    await expectStatus('toma física: un borrador con líneas aplicadas, no',
      await guardarToma(admin, 'tf9', { lines: lineas(1) }), S.DENIED);
    await expectStatus('toma física: un borrador sin countedLines, no',
      await guardarToma(admin, 'tf9', { countedLines: str('x') }), S.DENIED);
    await expectStatus('toma física: más de 1000 contados, no',
      await guardarToma(admin, 'tf9', { countedLines: arr(Array.from({ length: 1001 }, (_, i) => contado(`p${i}`, 1))) }), S.DENIED);
    await expectStatus('toma física: 1000 contados, sí',
      await guardarToma(admin, 'tf8', { countedLines: arr(Array.from({ length: 1000 }, (_, i) => contado(`p${i}`, 1))) }), S.OK);
    await guardarToma(admin, 'tf2');
    await guardarToma(admin, 'tf3');
    await guardarToma(admin, 'tf4');

    // Guardar otra vez (saveDraft existente): cabecera + countedLines mezclados.
    const reGuardar = (auth, docId, extra = {}) => patch(`companies/c1/stock-documents/${docId}`, auth, {
      date: ts, notes: str('Pasillo 2'), accountCode: str('1.1.03'), accountName: str('Transitoria inventarios'),
      updatedAt: ts, updatedBy: str('adm'), updatedByName: str('Admin'),
      countedLines: arr([contado('inv1', 12), contado('inv2', 3)]), ...extra });
    await expectStatus('toma física: el admin la vuelve a guardar en borrador',
      await reGuardar(admin, 'tf1'), S.OK);
    await expectStatus('toma física: el cajero (sin permiso) NO la guarda',
      await reGuardar(cashier, 'tf1'), S.DENIED);
    await expectStatus('toma física: al guardar no cambia la bodega',
      await reGuardar(admin, 'tf1', { warehouseCode: str('OTRA') }), S.DENIED);
    await expectStatus('toma física: ni el número',
      await reGuardar(admin, 'tf1', { number: str('TF-000099') }), S.DENIED);
    await expectStatus('toma física: en borrador no lleva líneas aplicadas',
      await reGuardar(admin, 'tf1', { lines: lineas(1) }), S.DENIED);
    await expectStatus('toma física: ni campos del servidor',
      await reGuardar(admin, 'tf1', { accountingSkipped: str('x') }), S.DENIED);

    // «Tomar acción» (takeCountAction): stock, artículo, kardex y documento a 'applied'.
    const tomarAccion = (auth, docId, extra = {}) => commitDocs(auth, [
      { path: 'companies/c1/products/inv1/stocks/BOD', fields: { qty: num(12), available: num(12) }, mask: true },
      { path: 'companies/c1/products/inv1', fields: { stockQty: num(12), stockAvailable: num(12) }, mask: true },
      { path: `companies/c1/stock-movements/tf-${docId}-${Math.random().toString(36).slice(2)}`, create: true,
        fields: { type: str('adjustment'), productId: str('inv1'), qtyDelta: num(2), sourceDocId: str(docId) } },
      { path: `companies/c1/stock-documents/${docId}`, mask: true, fields: { status: str('applied'),
        lines: arr([map({ productId: str('inv1'), qty: num(12), qtyBefore: num(10), qtyAfter: num(12), qtyDelta: num(2) })]),
        totalCost: num(2), appliedAt: ts, appliedBy: str('adm'), appliedByName: str('Admin'), updatedAt: ts, ...extra } },
    ]);
    await expectStatus('toma física: el cajero (sin permiso) NO toma acción',
      await tomarAccion(cashier, 'tf1'), S.DENIED);
    await expectStatus('toma física: aplicar a nombre de otro (appliedBy), no',
      await tomarAccion(admin, 'tf1', { appliedBy: str('otro') }), S.DENIED);
    await expectStatus('toma física: aplicar con 151 diferencias, no',
      await tomarAccion(admin, 'tf1', { lines: lineas(151) }), S.DENIED);
    await expectStatus('toma física: aplicar cambiando la bodega, no',
      await tomarAccion(admin, 'tf1', { warehouseCode: str('OTRA') }), S.DENIED);
    await expectStatus('toma física: aplicar y tocar countedLines, no',
      await tomarAccion(admin, 'tf1', { countedLines: arr([]) }), S.DENIED);
    await expectStatus('toma física: el admin toma acción (transacción completa)',
      await tomarAccion(admin, 'tf1'), S.OK);
    await expectStatus('toma física: aplicada ya no se guarda como borrador',
      await reGuardar(admin, 'tf1', { status: str('draft'), lines: arr([]) }), S.DENIED);
    await expectStatus('toma física: aplicada no se vuelve a aplicar',
      await tomarAccion(admin, 'tf1', { totalCost: num(3) }), S.DENIED);
    await expectStatus('toma física: aplicada no se borra',
      await del('companies/c1/stock-documents/tf1', admin), S.DENIED);
    await expectStatus('toma física: aplicada se anula',
      await anular(admin, 'tf1'), S.OK);

    // Borrar y anular un borrador.
    await expectStatus('toma física: el vendedor NO borra un borrador',
      await del('companies/c1/stock-documents/tf2', seller), S.DENIED);
    await expectStatus('toma física: el admin borra un borrador',
      await del('companies/c1/stock-documents/tf2', admin), S.OK);
    await expectStatus('toma física: el admin anula un borrador (solo el estado)',
      await patch('companies/c1/stock-documents/tf3', admin, { status: str('void'), voidedAt: ts, voidedBy: str('adm'),
        voidedByName: str('Admin'), voidReason: str('Se repite') }), S.OK);
    await expectStatus('toma física: el borrador no pasa a otro estado que applied o void',
      await patch('companies/c1/stock-documents/tf4', admin, { status: str('cancelled') }), S.DENIED);
    await expectStatus('inventario: un aplicado no se edita como borrador',
      await reGuardar(admin, 'sd4'), S.DENIED);

    // counters/stockDocuments: solo los campos de los tipos.
    await expectStatus('contador de inventario: el admin numera traspasos (transfer)',
      await patch('companies/c1/counters/stockDocuments', admin, { transfer: num(1) }), S.OK);
    await expectStatus('contador de inventario: un campo ajeno, no',
      await patch('companies/c1/counters/stockDocuments', admin, { invoices: num(1) }), S.DENIED);
    await expectStatus('contador de inventario: no se borra',
      await del('companies/c1/counters/stockDocuments', admin), S.DENIED);

    // cost-recalc-jobs: el admin encarga y cancela; lo demás es del servidor.
    const trabajo = (extra = {}) => ({ status: str('pending'), scope: str('all'), createdBy: str('adm'),
      createdByName: str('Admin'), createdAt: ts, ...extra });
    await expectStatus('recálculo: el admin encarga uno (todo)',
      await create('companies/c1/cost-recalc-jobs', 'j1', admin, trabajo()), S.OK);
    await expectStatus('recálculo: por categoría, con familyName',
      await create('companies/c1/cost-recalc-jobs', 'j2', admin,
        trabajo({ scope: str('family'), familyId: str('fam1'), familyName: str('Ferretería') })), S.OK);
    await expectStatus('recálculo: artículos elegidos (2)',
      await create('companies/c1/cost-recalc-jobs', 'j3', admin,
        trabajo({ scope: str('products'), productIds: list(['inv1', 'inv2']) })), S.OK);
    await expectStatus('recálculo: más de 200 artículos, no',
      await create('companies/c1/cost-recalc-jobs', 'j4', admin,
        trabajo({ scope: str('products'), productIds: list(Array.from({ length: 201 }, (_, i) => `p${i}`)) })), S.DENIED);
    await expectStatus('recálculo: por categoría sin familyId, no',
      await create('companies/c1/cost-recalc-jobs', 'j5', admin, trabajo({ scope: str('family') })), S.DENIED);
    await expectStatus('recálculo: un alcance que no existe, no',
      await create('companies/c1/cost-recalc-jobs', 'j6', admin, trabajo({ scope: str('warehouse') })), S.DENIED);
    await expectStatus('recálculo: no nace en curso',
      await create('companies/c1/cost-recalc-jobs', 'j7', admin, trabajo({ status: str('running') })), S.DENIED);
    await expectStatus('recálculo: a nombre de otro (createdBy), no',
      await create('companies/c1/cost-recalc-jobs', 'j8', admin, trabajo({ createdBy: str('otro') })), S.DENIED);
    await expectStatus('recálculo: con resultados del servidor, no',
      await create('companies/c1/cost-recalc-jobs', 'j9', admin, trabajo({ results: arr([]), total: num(0) })), S.DENIED);
    await expectStatus('recálculo: solo lectura NO encarga',
      await create('companies/c1/cost-recalc-jobs', 'j10', lector, trabajo({ createdBy: str('ro') })), S.DENIED);
    await expectStatus('recálculo: el cajero tampoco (la regla por defecto no aplica)',
      await create('companies/c1/cost-recalc-jobs', 'j11', cashier, trabajo({ createdBy: str('k1') })), S.DENIED);
    await expectStatus('recálculo: el vendedor lee',
      await req('companies/c1/cost-recalc-jobs/j1', seller), S.OK);
    await expectStatus('recálculo: otra empresa no lee',
      await req('companies/c1/cost-recalc-jobs/j1', ajeno), S.DENIED);
    await seed('companies/c1/cost-recalc-jobs', 'jRun', { status: str('running'), scope: str('all'), processed: num(40) });
    await seed('companies/c1/cost-recalc-jobs', 'jDone', { status: str('done'), scope: str('all'), processed: num(80) });
    const cancelarTrabajo = (auth, id, extra = {}) => patch(`companies/c1/cost-recalc-jobs/${id}`, auth,
      { status: str('cancelled'), cancelledAt: ts, ...extra });
    await expectStatus('recálculo: el cajero (sin permiso) NO cancela',
      await cancelarTrabajo(cashier, 'j1'), S.DENIED);
    await expectStatus('recálculo: el admin cancela uno pendiente',
      await cancelarTrabajo(admin, 'j1'), S.OK);
    await expectStatus('recálculo: el admin cancela uno en curso',
      await cancelarTrabajo(admin, 'jRun'), S.OK);
    await expectStatus('recálculo: uno terminado no se cancela',
      await cancelarTrabajo(admin, 'jDone'), S.DENIED);
    await expectStatus('recálculo: cancelar y tocar el avance, no',
      await cancelarTrabajo(admin, 'j2', { processed: num(0) }), S.DENIED);
    await expectStatus('recálculo: el cliente no lo marca terminado',
      await patch('companies/c1/cost-recalc-jobs/j2', admin, { status: str('done') }), S.DENIED);
    await expectStatus('recálculo: ni lo devuelve a pendiente',
      await patch('companies/c1/cost-recalc-jobs/j1', admin, { status: str('pending') }), S.DENIED);
    await expectStatus('recálculo: no se borra',
      await del('companies/c1/cost-recalc-jobs/j3', admin), S.DENIED);

    // stock-transfers: TransfersRepository + applyTransfer.
    await seed('companies/c1/products/inv1/stocks', 'BOD2', { qty: num(0), available: num(0) });
    const tLinea = (pid, q) => map({ productId: str(pid), productSku: str('INV-1'), productName: str('Tornillo'), qty: num(q) });
    const traspaso = (extra = {}) => ({ originWarehouseCode: str('BOD'), originWarehouseName: str('Bodega'),
      destinationWarehouseCode: str('BOD2'), destinationWarehouseName: str('Local'), transferredAt: ts,
      notes: str(''), lines: arr([tLinea('inv1', 2)]), updatedAt: ts, number: str('TRA-000001'), status: str('DRAFT'),
      createdBy: str('adm'), createdByName: str('Admin'), createdAt: ts, ...extra });
    const nuevoTraspaso = (auth, id, extra = {}) => commitDocs(auth, [
      { path: 'companies/c1/counters/stockDocuments', fields: { transfer: num(2) }, mask: true },
      { path: `companies/c1/stock-transfers/${id}`, create: true, fields: traspaso(extra) },
    ]);
    await expectStatus('traspasos: el admin guarda uno en borrador (con el contador)',
      await nuevoTraspaso(admin, 't1'), S.OK);
    await nuevoTraspaso(admin, 't2');
    await nuevoTraspaso(admin, 't3');
    await expectStatus('traspasos: el cajero (sin permiso) NO numera traspasos',
      await nuevoTraspaso(cashier, 't9'), S.DENIED);
    await expectStatus('traspasos: no nace recibido',
      await create('companies/c1/stock-transfers', 't9', admin, traspaso({ status: str('RECEIVED') })), S.DENIED);
    await expectStatus('traspasos: sin líneas, no',
      await create('companies/c1/stock-transfers', 't9', admin, traspaso({ lines: arr([]) })), S.DENIED);
    await expectStatus('traspasos: más de 100 líneas, no',
      await create('companies/c1/stock-transfers', 't9', admin,
        traspaso({ lines: arr(Array.from({ length: 101 }, (_, i) => tLinea(`p${i}`, 1))) })), S.DENIED);
    await expectStatus('traspasos: el contador NO crea',
      await create('companies/c1/stock-transfers', 't9', conta, traspaso()), S.DENIED);
    await expectStatus('traspasos: solo lectura NO crea',
      await create('companies/c1/stock-transfers', 't9', lector, traspaso()), S.DENIED);

    const editarTraspaso = (auth, id, extra = {}) => patch(`companies/c1/stock-transfers/${id}`, auth, {
      originWarehouseCode: str('BOD'), destinationWarehouseCode: str('BOD2'), notes: str('Reposición'),
      lines: arr([tLinea('inv1', 3)]), updatedAt: ts, ...extra });
    await expectStatus('traspasos: el admin edita el borrador',
      await editarTraspaso(admin, 't1'), S.OK);
    await expectStatus('traspasos: el cajero (sin permiso) NO edita',
      await editarTraspaso(cashier, 't1'), S.DENIED);
    await expectStatus('traspasos: editar no cambia el número',
      await editarTraspaso(admin, 't1', { number: str('TRA-000099') }), S.DENIED);
    await expectStatus('traspasos: el borrador no pasa a «en tránsito»',
      await patch('companies/c1/stock-transfers/t1', admin, { status: str('IN_TRANSIT') }), S.DENIED);

    const aplicarTraspaso = (auth, id, extra = {}) => commitDocs(auth, [
      { path: 'companies/c1/products/inv1/stocks/BOD', fields: { qty: num(9), available: num(9) }, mask: true },
      { path: 'companies/c1/products/inv1/stocks/BOD2', fields: { qty: num(3), available: num(3) }, mask: true },
      { path: `companies/c1/stock-movements/to-${id}-${Math.random().toString(36).slice(2)}`, create: true,
        fields: { type: str('transfer_out'), productId: str('inv1'), qtyDelta: num(-3), sourceDocType: str('transfer'), sourceDocId: str(id) } },
      { path: `companies/c1/stock-movements/ti-${id}-${Math.random().toString(36).slice(2)}`, create: true,
        fields: { type: str('transfer_in'), productId: str('inv1'), qtyDelta: num(3), sourceDocType: str('transfer'), sourceDocId: str(id) } },
      { path: `companies/c1/stock-transfers/${id}`, mask: true, fields: { status: str('RECEIVED'), receivedBy: str('adm'),
        receivedByName: str('Admin'), receivedAt: ts, updatedAt: ts, ...extra } },
    ]);
    await expectStatus('traspasos: el cajero (sin permiso) NO aplica',
      await aplicarTraspaso(cashier, 't1'), S.DENIED);
    await expectStatus('traspasos: aplicar a nombre de otro (receivedBy), no',
      await aplicarTraspaso(admin, 't1', { receivedBy: str('otro') }), S.DENIED);
    await expectStatus('traspasos: aplicar y cambiar las líneas, no',
      await aplicarTraspaso(admin, 't1', { lines: arr([tLinea('inv1', 1)]) }), S.DENIED);
    await expectStatus('traspasos: el admin aplica (dos bodegas + dos movimientos + traspaso en una transacción)',
      await aplicarTraspaso(admin, 't1'), S.OK);
    await expectStatus('traspasos: aplicado no se vuelve a aplicar',
      await aplicarTraspaso(admin, 't1', { receivedByName: str('Otra vez') }), S.DENIED);
    await expectStatus('traspasos: aplicado no se edita',
      await editarTraspaso(admin, 't1', { status: str('DRAFT') }), S.DENIED);
    await expectStatus('traspasos: aplicado no se cancela',
      await patch('companies/c1/stock-transfers/t1', admin, { status: str('CANCELLED'), cancelReason: str('x') }), S.DENIED);

    const enlazarGuia = (auth, id, extra = {}) => patch(`companies/c1/stock-transfers/${id}`, auth,
      { waybillId: str('g-tra-1'), updatedAt: ts, ...extra });
    await expectStatus('traspasos: el cajero (sin permiso) NO enlaza la guía',
      await enlazarGuia(cashier, 't1'), S.DENIED);
    await expectStatus('traspasos: enlazar la guía y tocar más, no',
      await enlazarGuia(admin, 't1', { notes: str('x') }), S.DENIED);
    await expectStatus('traspasos: el admin enlaza la guía a uno aplicado',
      await enlazarGuia(admin, 't1'), S.OK);
    await expectStatus('traspasos: la guía se enlaza una sola vez',
      await enlazarGuia(admin, 't1', { waybillId: str('g-tra-2') }), S.DENIED);
    await expectStatus('traspasos: el admin enlaza la guía a un borrador',
      await enlazarGuia(admin, 't3'), S.OK);
    await expectStatus('traspasos: editar el borrador no cambia la guía enlazada',
      await editarTraspaso(admin, 't3', { waybillId: str('otra') }), S.DENIED);

    const cancelarTraspaso = (auth, id, extra = {}) => patch(`companies/c1/stock-transfers/${id}`, auth, {
      status: str('CANCELLED'), cancelReason: str('Ya no se envía'), cancelledBy: str('adm'),
      cancelledByName: str('Admin'), cancelledAt: ts, updatedAt: ts, ...extra });
    await expectStatus('traspasos: cancelar sin motivo, no',
      await cancelarTraspaso(admin, 't2', { cancelReason: str(' ') }), S.DENIED);
    await expectStatus('traspasos: el cajero (sin permiso) NO cancela',
      await cancelarTraspaso(cashier, 't2'), S.DENIED);
    await expectStatus('traspasos: el admin cancela un borrador con motivo',
      await cancelarTraspaso(admin, 't2'), S.OK);
    await expectStatus('traspasos: a uno cancelado no se le enlaza guía',
      await enlazarGuia(admin, 't2'), S.DENIED);
    await expectStatus('traspasos: cancelado no vuelve a borrador',
      await editarTraspaso(admin, 't2', { status: str('DRAFT') }), S.DENIED);
    await expectStatus('traspasos: no se borran',
      await del('companies/c1/stock-transfers/t2', admin), S.DENIED);

    // personas.priceList: 1 a 4, entero.
    const cliente = extra => ({ taxId: str('0912345678'), name: str('CLIENTE LISTA'), roles: list(['customer']), ...extra });
    await expectStatus('lista de precios: el vendedor crea un cliente con la lista 2',
      await create('companies/c1/personas', 'pl1', seller, cliente({ priceList: int(2) })), S.OK);
    await expectStatus('lista de precios: la 5 no existe',
      await create('companies/c1/personas', 'pl2', seller, cliente({ priceList: int(5) })), S.DENIED);
    await expectStatus('lista de precios: la 0 tampoco',
      await create('companies/c1/personas', 'pl3', seller, cliente({ priceList: int(0) })), S.DENIED);
    await expectStatus('lista de precios: como texto, no',
      await create('companies/c1/personas', 'pl4', seller, cliente({ priceList: str('2') })), S.DENIED);
    await expectStatus('lista de precios: el vendedor la cambia a 4',
      await patch('companies/c1/personas/pl1', seller, { priceList: int(4) }), S.OK);
    await expectStatus('lista de precios: sin lista sigue valiendo',
      await create('companies/c1/personas', 'pl5', seller, cliente({})), S.OK);

    // Combos con la ficha completa (4 listas, comisión, turismo, imágenes, categoría).
    const precios = arr([1, 2, 3, 4].map(n => map({ list: int(n), price: num(10 - n), marginPct: num(20), maxDiscountPct: num(5) })));
    await expectStatus('combos: con la ficha completa (precios, comisión, turismo, imágenes, EAN, categoría)',
      await create('companies/c1/products', 'cmb6', seller, combo({ prices: precios, commissionPct: num(3), isTourism: bool(true),
        barcode: str('7861234567890'), imageUrl: str('https://x/img.jpg'), imageUrls: list(['https://x/img.jpg']),
        familyId: str('fam1'), familyName: str('Ferretería'), saleUnitCode: str('UND'), isActive: bool(true) })), S.OK);
    await expectStatus('combos: imágenes por lote (solo imageUrl e imageUrls)',
      await patch('companies/c1/products/cmb6', admin, { imageUrl: str('https://x/b.jpg'), imageUrls: list(['https://x/b.jpg']) }), S.OK);
    await expectStatus('combos: cambiar sus 4 precios',
      await patch('companies/c1/products/cmb6', seller, { prices: precios, salePrice: num(9) }), S.OK);
    await expectStatus('combos: quitarle los componentes, no',
      await patch('companies/c1/products/cmb6', seller, { comboItems: arr([]) }), S.DENIED);
  }
  // ── permisos de inventario por rol (2026-12-23) ──────────────────────────────
  // El admin siempre; los demás según companies/{cid}/roles/{rol}.permissions →
  // roles/{rol}.permissions (solo tipo 'system') → matriz por defecto (el
  // vendedor: stock.create y stock.edit). c1 no tiene roles de empresa (matriz);
  // c5 sí: al cajero le dan todo, al contador solo stock.create y al vendedor
  // se lo quitan. Ver hasStockPerm() en firestore.rules.
  {
    const arr = vals => ({ arrayValue: { values: vals } });
    const map = fields => ({ mapValue: { fields } });
    const ts = { timestampValue: new Date().toISOString() };
    let seq = 0;
    const uniq = p => `${p}-${++seq}`;
    // Marca de tiempo nueva en cada escritura: una que no cambia nada no
    // aparece en affectedKeys() y no probaría la regla.
    const tsN = () => ({ timestampValue: new Date(Date.now() + (++seq) * 1000).toISOString() });

    await seed('companies', 'c5', { name: str('Empresa cinco') });
    await seed('companies/c5/roles', 'cashier', { type: str('system'),
      permissions: list(['stock.view', 'stock.create', 'stock.edit', 'stock.delete', 'pos.view', 'products.create']) });
    await seed('companies/c5/roles', 'accountant', { type: str('system'),
      permissions: list(['stock.view', 'stock.create', 'purchases.view', 'products.create']) });
    await seed('companies/c5/roles', 'seller', { type: str('system'), permissions: list(['stock.view', 'products.edit']) });
    await seed('roles', 'bodeguero', { type: str('system'), permissions: list(['stock.view', 'stock.create']) });
    for (const cid of ['c1', 'c5']) {
      await seed(`companies/${cid}/products`, 'pp', { sku: str('PP-1'), name: str('Perno'), salePrice: num(2), stockQty: num(100), trackStock: bool(true) });
      await seed(`companies/${cid}/products/pp/stocks`, 'BOD', { qty: num(100), available: num(100) });
      await seed(`companies/${cid}/products/pp/stocks`, 'BOD2', { qty: num(0), available: num(0) });
    }

    const who = {
      'admin (c5)':                       { cid: 'c5', uid: 'a5', role: 'admin',      perms: 'CED' },
      'cajero con permiso (c5)':          { cid: 'c5', uid: 'k5', role: 'cashier',    perms: 'CED' },
      'cajero sin permiso (c1, matriz)':  { cid: 'c1', uid: 'k1', role: 'cashier',    perms: '' },
      'contador con stock.create (c5)':   { cid: 'c5', uid: 't5', role: 'accountant', perms: 'C' },
      'contador por defecto (c1)':        { cid: 'c1', uid: 't1', role: 'accountant', perms: '' },
      'vendedor por defecto (c1)':        { cid: 'c1', uid: 'libre', role: 'seller',  perms: '' }, // sin inventario por defecto (2026-12-23)
      'vendedor sin permiso (c5)':        { cid: 'c5', uid: 'v5', role: 'seller',     perms: '' },
      'rol de plataforma bodeguero (c1)': { cid: 'c1', uid: 'b1', role: 'bodeguero',  perms: 'C' },
      'solo lectura (c5)':                { cid: 'c5', uid: 'r5', role: 'read_only',  perms: '' },
    };
    for (const w of Object.values(who)) w.auth = token({ uid: w.uid, role: w.role, companyId: w.cid });

    const linea = map({ productId: str('pp'), qty: num(1), qtyBefore: num(100), qtyAfter: num(101), qtyDelta: num(1) });
    const doc = (extra = {}) => ({ type: str('receipt'), number: str('ING-000009'), status: str('applied'),
      warehouseCode: str('BOD'), lines: arr([linea]), totalCost: num(1), ...extra });
    const draft = (uid, extra = {}) => doc({ type: str('physicalCount'), number: str('TF-000009'), status: str('draft'),
      lines: arr([]), countedLines: arr([map({ productId: str('pp'), counted: num(101) })]), createdBy: str(uid), ...extra });
    const transfer = (uid, extra = {}) => ({ originWarehouseCode: str('BOD'), destinationWarehouseCode: str('BOD2'),
      lines: arr([map({ productId: str('pp'), qty: num(1) })]), number: str('TRA-000009'), status: str('DRAFT'),
      createdBy: str(uid), createdAt: ts, updatedAt: ts, ...extra });
    const stockW = (P, wh, q) => ({ path: `${P}/products/pp/stocks/${wh}`, fields: { qty: num(q), available: num(q) }, mask: true });
    const productW = (P, extra = {}) => ({ path: `${P}/products/pp`, mask: true,
      fields: { stockQty: num(101), stockAvailable: num(101), updatedAt: ts, ...extra } });
    const moveW = (P, id, extra = {}) => ({ path: `${P}/stock-movements/${uniq('mv')}`, create: true,
      fields: { type: str('adjustment'), productId: str('pp'), qtyDelta: num(1), sourceDocId: str(id), ...extra } });

    // Cada acción siembra lo que necesita con un id nuevo: así no depende de las otras.
    // [nombre, permiso que pide (C = stock.create, E = stock.edit, D = stock.delete), escritura]
    const acciones = [
      ['aplica un ingreso (contador + stock + artículo + kardex + documento)', 'C', async ({ auth, cid }) => {
        const P = `companies/${cid}`, id = uniq('sd');
        return commitDocs(auth, [
          { path: `${P}/counters/stockDocuments`, fields: { receipt: num(9) }, mask: true },
          stockW(P, 'BOD', 101), productW(P, { averageCost: num(1) }), moveW(P, id),
          { path: `${P}/stock-documents/${id}`, create: true, fields: doc() }]);
      }],
      ['edita notas y adjuntos de un aplicado', 'E', async ({ auth, cid }) => {
        const P = `companies/${cid}`, id = uniq('sd');
        await seed(`${P}/stock-documents`, id, doc());
        return patch(`${P}/stock-documents/${id}`, auth, { notes: str('Revisado'), attachments: arr([]) });
      }],
      ['anula un aplicado (movimientos inversos)', 'D', async ({ auth, cid, uid }) => {
        const P = `companies/${cid}`, id = uniq('sd');
        await seed(`${P}/stock-documents`, id, doc());
        return commitDocs(auth, [stockW(P, 'BOD', 100), productW(P), moveW(P, id, { qtyDelta: num(-1), isReversal: bool(true) }),
          { path: `${P}/stock-documents/${id}`, mask: true, fields: { status: str('void'), voidedAt: ts,
            voidedBy: str(uid), voidReason: str('Error') } }]);
      }],
      ['guarda una toma física en borrador', 'C', async ({ auth, cid, uid }) => {
        const P = `companies/${cid}`, id = uniq('tf');
        return commitDocs(auth, [{ path: `${P}/counters/stockDocuments`, fields: { physicalCount: num(9) }, mask: true },
          { path: `${P}/stock-documents/${id}`, create: true, fields: draft(uid) }]);
      }],
      ['«Tomar acción» en una toma física', 'C', async ({ auth, cid, uid }) => {
        const P = `companies/${cid}`, id = uniq('tf');
        await seed(`${P}/stock-documents`, id, draft('otro'));
        return commitDocs(auth, [stockW(P, 'BOD', 101), productW(P), moveW(P, id),
          { path: `${P}/stock-documents/${id}`, mask: true, fields: { status: str('applied'), lines: arr([linea]),
            appliedAt: ts, appliedBy: str(uid), updatedAt: ts } }]);
      }],
      ['borra un borrador de toma física', 'D', async ({ auth, cid }) => {
        const P = `companies/${cid}`, id = uniq('tf');
        await seed(`${P}/stock-documents`, id, draft('otro'));
        return del(`${P}/stock-documents/${id}`, auth);
      }],
      ['crea un traspaso (con el contador)', 'C', async ({ auth, cid, uid }) => {
        const P = `companies/${cid}`, id = uniq('tr');
        return commitDocs(auth, [{ path: `${P}/counters/stockDocuments`, fields: { transfer: num(9) }, mask: true },
          { path: `${P}/stock-transfers/${id}`, create: true, fields: transfer(uid) }]);
      }],
      ['edita un borrador de traspaso', 'E', async ({ auth, cid }) => {
        const P = `companies/${cid}`, id = uniq('tr');
        await seed(`${P}/stock-transfers`, id, transfer('otro'));
        return patch(`${P}/stock-transfers/${id}`, auth, { notes: str('Reposición'), lines: arr([map({ productId: str('pp'), qty: num(2) })]) });
      }],
      ['aplica un traspaso (dos bodegas + dos movimientos)', 'C', async ({ auth, cid, uid }) => {
        const P = `companies/${cid}`, id = uniq('tr');
        await seed(`${P}/stock-transfers`, id, transfer('otro'));
        return commitDocs(auth, [stockW(P, 'BOD', 99), stockW(P, 'BOD2', 1),
          moveW(P, id, { type: str('transfer_out') }), moveW(P, id, { type: str('transfer_in') }),
          { path: `${P}/stock-transfers/${id}`, mask: true, fields: { status: str('RECEIVED'), receivedBy: str(uid), receivedAt: ts } }]);
      }],
      ['genera la guía de un traspaso (waybillId)', 'C', async ({ auth, cid }) => {
        const P = `companies/${cid}`, id = uniq('tr');
        await seed(`${P}/stock-transfers`, id, transfer('otro'));
        return patch(`${P}/stock-transfers/${id}`, auth, { waybillId: str('g1'), updatedAt: ts });
      }],
      ['cancela un borrador de traspaso', 'E', async ({ auth, cid, uid }) => {
        const P = `companies/${cid}`, id = uniq('tr');
        await seed(`${P}/stock-transfers`, id, transfer('otro'));
        return patch(`${P}/stock-transfers/${id}`, auth, { status: str('CANCELLED'), cancelReason: str('No va'),
          cancelledBy: str(uid), cancelledAt: ts });
      }],
      ['encarga un recálculo de costos', 'E', async ({ auth, cid, uid }) =>
        create(`companies/${cid}/cost-recalc-jobs`, uniq('job'), auth, { status: str('pending'), scope: str('all'), createdBy: str(uid) })],
      ['cancela un recálculo de costos', 'E', async ({ auth, cid }) => {
        const P = `companies/${cid}`, id = uniq('job');
        await seed(`${P}/cost-recalc-jobs`, id, { status: str('pending'), scope: str('all'), createdBy: str('otro') });
        return patch(`${P}/cost-recalc-jobs/${id}`, auth, { status: str('cancelled'), cancelledAt: ts });
      }],
      ['guarda la ubicación en bodega (repisa, fila, columna)', 'E', async ({ auth, cid }) =>
        patch(`companies/${cid}/products/pp/stocks/BOD`, auth, { location: str(uniq('A')), shelf: str(uniq('s')), row: str('3'), column: str('4') })],
      ['corrige las existencias desde el kardex', 'E', async ({ auth, cid }) => {
        const P = `companies/${cid}`;
        return commitDocs(auth, [
          { path: `${P}/products/pp/stocks/BOD`, fields: { qty: num(100), available: num(100), recountedAt: tsN() }, mask: true },
          productW(P, { stockRecountedAt: tsN() })]);
      }],
    ];
    for (const [rol, w] of Object.entries(who)) {
      for (const [accion, perm, run] of acciones) {
        const puede = w.perms.includes(perm);
        await expectStatus(`permisos de inventario: ${rol} ${puede ? 'SÍ' : 'NO'} ${accion}`, await run(w), puede ? S.OK : S.DENIED);
      }
    }

    // Lo de siempre sigue valiendo para un rol con permiso: solo cambia QUIÉN.
    const k5 = who['cajero con permiso (c5)'];
    const t5 = who['contador con stock.create (c5)'];
    // «Aplicar costos» sin costPrice: stock.edit. (El vendedor edita el artículo
    // entero por su propia regla, con o sin permiso de inventario: no entra aquí.)
    const aplicarCostos = ({ auth, cid }) =>
      patch(`companies/${cid}/products/pp`, auth, { averageCost: num(seq + 0.5), costRecalculatedAt: tsN(), updatedAt: tsN() });
    for (const [rol, ok] of [['admin (c5)', true], ['cajero con permiso (c5)', true], ['cajero sin permiso (c1, matriz)', false],
      ['contador con stock.create (c5)', false], ['contador por defecto (c1)', false], ['rol de plataforma bodeguero (c1)', false],
      ['solo lectura (c5)', false]]) {
      await expectStatus(`permisos de inventario: ${rol} ${ok ? 'SÍ' : 'NO'} «Aplica costos» (averageCost)`,
        await aplicarCostos(who[rol]), ok ? S.OK : S.DENIED);
    }
    const sdAplicado = async () => { const id = uniq('sd'); await seed('companies/c5/stock-documents', id, doc()); return id; };
    await expectStatus('permisos de inventario: el cajero con permiso NO anula sin motivo',
      await patch(`companies/c5/stock-documents/${await sdAplicado()}`, k5.auth,
        { status: str('void'), voidedAt: ts, voidedBy: str('k5'), voidReason: str(' ') }), S.DENIED);
    await expectStatus('permisos de inventario: el cajero con permiso NO anula a nombre de otro',
      await patch(`companies/c5/stock-documents/${await sdAplicado()}`, k5.auth,
        { status: str('void'), voidedAt: ts, voidedBy: str('otro'), voidReason: str('x') }), S.DENIED);
    await expectStatus('permisos de inventario: el cajero con permiso NO cambia las líneas de un aplicado',
      await patch(`companies/c5/stock-documents/${await sdAplicado()}`, k5.auth, { lines: arr([]) }), S.DENIED);
    await expectStatus('permisos de inventario: el cajero con permiso NO borra un aplicado',
      await del(`companies/c5/stock-documents/${await sdAplicado()}`, k5.auth), S.DENIED);
    await expectStatus('permisos de inventario: el cajero con permiso NO aplica 151 líneas',
      await create('companies/c5/stock-documents', uniq('sd'), k5.auth,
        doc({ lines: arr(Array.from({ length: 151 }, (_, i) => map({ productId: str(`q${i}`), qtyDelta: num(1) }))) })), S.DENIED);
    await expectStatus('permisos de inventario: el cajero con permiso NO escribe journalEntryId',
      await create('companies/c5/stock-documents', uniq('sd'), k5.auth, doc({ journalEntryId: str('je') })), S.DENIED);
    await expectStatus('permisos de inventario: el cajero con permiso NO pone un campo ajeno en el contador',
      await patch('companies/c5/counters/stockDocuments', k5.auth, { invoices: num(1) }), S.DENIED);
    await expectStatus('permisos de inventario: el cajero con permiso NO borra el contador',
      await del('companies/c5/counters/stockDocuments', k5.auth), S.DENIED);
    await seed('companies/c5/stock-movements', 'mvFijo', { qtyDelta: num(1) });
    await expectStatus('permisos de inventario: el cajero con permiso NO edita el kardex',
      await patch('companies/c5/stock-movements/mvFijo', k5.auth, { qtyDelta: num(9) }), S.DENIED);
    await expectStatus('permisos de inventario: el cajero con permiso NO borra el kardex',
      await del('companies/c5/stock-movements/mvFijo', k5.auth), S.DENIED);
    await expectStatus('permisos de inventario: el cajero con permiso NO borra existencias',
      await del('companies/c5/products/pp/stocks/BOD2', k5.auth), S.DENIED);
    await expectStatus('permisos de inventario: el cajero con permiso NO borra un traspaso',
      await del('companies/c5/stock-transfers/x', k5.auth), S.DENIED);
    await expectStatus('permisos de inventario: el cajero con permiso NO encarga un recálculo a nombre de otro',
      await create('companies/c5/cost-recalc-jobs', uniq('job'), k5.auth, { status: str('pending'), scope: str('all'), createdBy: str('otro') }), S.DENIED);
    await expectStatus('permisos de inventario: el cajero con permiso NO cambia el precio (es catálogo)',
      await patch('companies/c5/products/pp', k5.auth, { salePrice: num(1) }), S.DENIED);
    await expectStatus('permisos de inventario: ni el precio junto con el stock',
      await patch('companies/c5/products/pp', k5.auth, { stockQty: num(1), salePrice: num(1) }), S.DENIED);
    await expectStatus('permisos de inventario: el contador con stock.create sí mueve stockQty y averageCost',
      await patch('companies/c5/products/pp', t5.auth, { stockQty: num(98), stockAvailable: num(98), averageCost: num(3) }), S.OK);
    await expectStatus('permisos de inventario: «Corregir stock» (stockRecountedAt) sin stock.edit, no (contador con stock.create)',
      await patch('companies/c5/products/pp', t5.auth, { stockQty: num(97), stockRecountedAt: tsN() }), S.DENIED);
    await expectStatus('permisos de inventario: la ubicación en bodega sin stock.edit, no (contador con stock.create)',
      await patch('companies/c5/products/pp/stocks/BOD', t5.auth, { shelf: str('Z9') }), S.DENIED);
    await expectStatus('permisos de inventario: «Corregir stock» en la bodega (recountedAt) sin stock.edit, no',
      await patch('companies/c5/products/pp/stocks/BOD', t5.auth, { qty: num(5), recountedAt: tsN() }), S.DENIED);
    await expectStatus('permisos de inventario: con stock.create crea la bodega con la ubicación vacía',
      await create('companies/c5/products/pp/stocks', 'BOD9', t5.auth, { warehouseCode: str('BOD9'), qty: num(1), available: num(1), location: str('') }), S.OK);
    await expectStatus('permisos de inventario: con stock.create, la bodega nueva con ubicación, no',
      await create('companies/c5/products/pp/stocks', 'BOD8', t5.auth, { warehouseCode: str('BOD8'), qty: num(1), location: str('Pasillo 3') }), S.DENIED);
    await expectStatus('permisos de inventario: «Aplicar costos» con costPrice sin products.edit, no (cajero con stock.edit)',
      await patch('companies/c5/products/pp', k5.auth, { averageCost: num(7), costPrice: num(7), costRecalculatedAt: tsN() }), S.DENIED);
    await seed('companies/c5/roles', 'costos', { type: str('custom'), permissions: list(['stock.view', 'stock.edit', 'products.edit']) });
    const costos5 = token({ uid: 'cs5', role: 'costos', companyId: 'c5' });
    await expectStatus('permisos de inventario: «Aplicar costos» con costPrice, con stock.edit + products.edit',
      await patch('companies/c5/products/pp', costos5, { averageCost: num(8), costPrice: num(8), costRecalculatedAt: tsN(), updatedAt: tsN() }), S.OK);
    await expectStatus('permisos de inventario: con stock.edit + products.edit, el precio de venta NO',
      await patch('companies/c5/products/pp', costos5, { costPrice: num(9), salePrice: num(9) }), S.DENIED);
    await expectStatus('permisos de inventario: «Aplicar costos» con costPrice, el vendedor por defecto',
      await patch('companies/c1/products/pp', seller, { averageCost: num(6), costPrice: num(6), costRecalculatedAt: tsN() }), S.OK);
    await expectStatus('permisos de inventario: un cajero de otra empresa NO usa los roles de c5',
      await create('companies/c5/stock-documents', uniq('sd'), token({ uid: 'x', role: 'cashier', companyId: 'c2' }), doc()), S.DENIED);
    await expectStatus('permisos de inventario: sin rol en el token, no',
      await create('companies/c5/stock-documents', uniq('sd'), token({ uid: 'nr', companyId: 'c5' }), doc()), S.DENIED);

    // Los roles de la empresa: hasStockPerm() los lee, así que solo el admin los escribe.
    await expectStatus('roles de empresa: el cajero lee el suyo',
      await req('companies/c5/roles/cashier', k5.auth), S.OK);
    await expectStatus('roles de empresa: otra empresa no los lee',
      await req('companies/c5/roles/cashier', ajeno), S.DENIED);
    await expectStatus('roles de empresa: el cajero NO se da permisos',
      await patch('companies/c1/roles/cashier', cashier, { permissions: list(['stock.create']) }), S.DENIED);
    await expectStatus('roles de empresa: el cajero con permiso NO se da más',
      await patch('companies/c5/roles/accountant', k5.auth, { permissions: list(['stock.delete']) }), S.DENIED);
    await expectStatus('roles de empresa: el vendedor NO crea un rol (antes lo dejaba la regla por defecto)',
      await create('companies/c1/roles', 'cashier', seller, { permissions: list(['stock.create']) }), S.DENIED);
    await expectStatus('roles de empresa: el contador NO los edita',
      await patch('companies/c5/roles/accountant', t5.auth, { permissions: list(['stock.view', 'stock.create', 'stock.delete']) }), S.DENIED);
    await expectStatus('roles de empresa: el admin de otra empresa NO los edita',
      await patch('companies/c5/roles/cashier', ajeno, { permissions: list([]) }), S.DENIED);
    await expectStatus('roles de empresa: el admin los edita (Perfiles y roles)',
      await patch('companies/c5/roles/accountant', who['admin (c5)'].auth,
        { permissions: list(['stock.view', 'stock.create', 'purchases.view', 'products.create']) }), S.OK);
    await expectStatus('roles de empresa: el admin crea un rol propio',
      await create('companies/c5/roles', 'bodega', who['admin (c5)'].auth, { type: str('custom'), permissions: list(['stock.view', 'stock.edit']) }), S.OK);
    const bodega5 = { auth: token({ uid: 'bg5', role: 'bodega', companyId: 'c5' }), cid: 'c5', uid: 'bg5' };
    await expectStatus('roles de empresa: un rol propio con stock.edit edita notas',
      await acciones[1][2](bodega5), S.OK);
    await expectStatus('roles de empresa: el mismo rol propio NO aplica (sin stock.create)',
      await acciones[0][2](bodega5), S.DENIED);
    await expectStatus('roles de empresa: un rol de empresa manda sobre la matriz (el admin le quita stock al vendedor de c5)',
      await acciones[0][2](who['vendedor sin permiso (c5)']), S.DENIED);

    // Un rol 'custom' de /roles no cuenta: lo puede crear el admin de cualquier empresa.
    await expectStatus('roles de plataforma: el admin de otra empresa crea /roles/cashier (custom)',
      await create('roles', 'cashier', ajeno, { type: str('custom'), permissions: list(['stock.view', 'stock.create', 'stock.edit', 'stock.delete']) }), S.OK);
    await expectStatus('roles de plataforma: aun así el cajero de c1 NO aplica (un custom de /roles no cuenta)',
      await acciones[0][2](who['cajero sin permiso (c1, matriz)']), S.DENIED);
    await expectStatus('roles de plataforma: el cajero con rol de empresa (c5) sigue pudiendo',
      await acciones[0][2](k5), S.OK);

    // Importación de Artículos con existencias: artículo con stockQty > 0, su
    // bodega y el movimiento «Carga inicial por importación», en el mismo lote.
    const importar = async ({ auth, cid }, n, qty = 5) => {
      const P = `companies/${cid}`, writes = [];
      for (let i = 0; i < n; i++) {
        const pid = uniq('imp');
        writes.push({ path: `${P}/products/${pid}`, create: true, fields: { sku: str(pid), name: str('Importado'),
          stockQty: num(qty), stockAvailable: num(qty), averageCost: num(1), trackStock: bool(true) } });
        writes.push({ path: `${P}/products/${pid}/stocks/BOD`, create: true,
          fields: { warehouseCode: str('BOD'), qty: num(qty), available: num(qty), reserved: num(0) } });
        writes.push({ path: `${P}/stock-movements/${uniq('im')}`, create: true, fields: { type: str('adjustment'),
          productId: str(pid), qtyDelta: num(qty), reason: str('Carga inicial por importación') } });
      }
      return commitDocs(auth, writes);
    };
    await expectStatus('importación: el cajero con stock.create crea artículos con existencias (1 fila)',
      await importar(k5, 1), S.OK);
    await expectStatus('importación: el cajero sin stock.create, con existencias, no',
      await importar(who['cajero sin permiso (c1, matriz)'], 1), S.DENIED);
    await expectStatus('importación: el cajero sin stock.create, sin existencias, sí (solo el artículo)',
      await create('companies/c1/products', uniq('imp'), cashier, { sku: str('IMP-0'), name: str('X'), stockQty: num(0) }), S.OK);
    await expectStatus('importación: el contador por defecto, con existencias, no',
      await importar(who['contador por defecto (c1)'], 1), S.DENIED);
    await expectStatus('importación: solo lectura no crea artículos',
      await importar(who['solo lectura (c5)'], 1), S.DENIED);
    await expectStatus('importación: lote de 450 escrituras (150 artículos), el cajero con permiso',
      await importar(k5, 150), S.OK);
    await expectStatus('importación: lote de 450 escrituras, el contador con stock.create',
      await importar(t5, 150), S.OK);
    await expectStatus('importación: lote de 450 escrituras, el rol de plataforma bodeguero NO (no crea artículos)',
      await importar(who['rol de plataforma bodeguero (c1)'], 150), S.DENIED);

    // Transacciones completas de Conectate: el límite de get()/exists() de las
    // reglas es 20 por transacción. El rol se lee una vez (Firestore lo cachea).
    const N = 150;
    for (const cid of ['c1', 'c5']) {
      for (let i = 0; i < N; i++) {
        await seed(`companies/${cid}/products`, `big${i}`, { sku: str(`B-${i}`), name: str('Grande'), stockQty: num(0) });
      }
    }
    // Las negadas con menos líneas: con 450 escrituras el emulador corta la
    // respuesta de error (500 RST_STREAM) en vez de devolver el 403.
    const big = async ({ auth, cid }, n = N) => {
      const P = `companies/${cid}`, id = uniq('big'), lines = [], writes = [];
      for (let i = 0; i < n; i++) {
        lines.push(map({ productId: str(`big${i}`), qty: num(1), qtyDelta: num(1) }));
        writes.push({ path: `${P}/products/big${i}/stocks/BOD`, fields: { qty: num(1), available: num(1) }, mask: true });
        writes.push({ path: `${P}/products/big${i}`, mask: true,
          fields: { stockQty: num(1), stockAvailable: num(1), averageCost: num(1), updatedAt: ts } });
        writes.push({ path: `${P}/stock-movements/${uniq('bm')}`, create: true,
          fields: { type: str('adjustment'), productId: str(`big${i}`), qtyDelta: num(1), sourceDocId: str(id) } });
      }
      writes.push({ path: `${P}/counters/stockDocuments`, fields: { receipt: num(99) }, mask: true });
      writes.push({ path: `${P}/stock-documents/${id}`, create: true, fields: doc({ lines: arr(lines) }) });
      return commitDocs(auth, writes);
    };
    await expectStatus(`transacción de ${N} líneas (${3 * N + 2} escrituras): el cajero con permiso (rol de empresa)`,
      await big(k5), S.OK);
    await expectStatus(`transacción de ${N} líneas: el contador con stock.create`,
      await big(t5), S.OK);
    await expectStatus(`transacción de ${N} líneas: el admin (sin leer roles)`,
      await big(who['admin (c5)']), S.OK);
    await expectStatus(`transacción de ${N} líneas: el rol de plataforma bodeguero (2 documentos de rol)`,
      await big(who['rol de plataforma bodeguero (c1)']), S.OK);
    // La matriz ya no da inventario a nadie que no sea admin: el camino de
    // «2 exists sin documento» se comprueba negando, con pocas líneas (con
    // 450 escrituras denegadas el emulador corta con 500 RST_STREAM).
    await expectStatus('transacción de 10 líneas: el vendedor por la matriz, no (2 exists sin documento)',
      await big(who['vendedor por defecto (c1)'], 10), S.DENIED);
    await expectStatus('transacción de 10 líneas: el cajero sin permiso, no',
      await big(who['cajero sin permiso (c1, matriz)'], 10), S.DENIED);
    await expectStatus('transacción de 10 líneas: el vendedor al que se lo quitaron, no',
      await big(who['vendedor sin permiso (c5)'], 10), S.DENIED);
    // Traspaso de 100 líneas: 2 bodegas y 2 movimientos por línea (401 escrituras).
    const bigTransfer = async ({ auth, cid, uid }, n = 100) => {
      const P = `companies/${cid}`, id = uniq('btr'), writes = [];
      const tl = Array.from({ length: n }, (_, i) => map({ productId: str(`big${i}`), qty: num(1) }));
      await seed(`${P}/stock-transfers`, id, transfer('otro', { lines: arr(tl) }));
      for (let i = 0; i < n; i++) {
        writes.push({ path: `${P}/products/big${i}/stocks/BOD`, fields: { qty: num(0), available: num(0) }, mask: true });
        writes.push({ path: `${P}/products/big${i}/stocks/BOD2`, fields: { qty: num(1), available: num(1) }, mask: true });
        for (const t of ['transfer_out', 'transfer_in']) {
          writes.push({ path: `${P}/stock-movements/${uniq('bt')}`, create: true,
            fields: { type: str(t), productId: str(`big${i}`), qtyDelta: num(1), sourceDocId: str(id) } });
        }
      }
      writes.push({ path: `${P}/stock-transfers/${id}`, mask: true, fields: { status: str('RECEIVED'), receivedBy: str(uid), receivedAt: ts } });
      return commitDocs(auth, writes);
    };
    await expectStatus('traspaso de 100 líneas (401 escrituras): el cajero con permiso',
      await bigTransfer(k5), S.OK);
    await expectStatus('traspaso de 100 líneas: el contador con solo stock.create',
      await bigTransfer(t5), S.OK);
    await expectStatus('traspaso de 5 líneas: el cajero sin permiso, no',
      await bigTransfer(who['cajero sin permiso (c1, matriz)'], 5), S.DENIED);
  }
  // ── activos fijos (2026-12-29) ───────────────────────────────────────────
  {
    const FA = 'companies/c1/fixed_assets';
    const int = v => ({ integerValue: String(v) });
    const nulo = { nullValue: null };
    const activo = (over = {}) => ({
      name: str('Laptop'), category: str('computer'), isActive: bool(true), depreciable: bool(true),
      acquisitionDate: ts(), acquisitionCost: num(1200), residualValue: num(120), usefulLifeMonths: int(36),
      accumulatedDepreciation: num(0), remainingValue: num(1200), depreciatedMonths: { arrayValue: {} },
      depreciatedThroughMonthKey: nulo,
      assetAccountCode: str('1.2.01.005'), accDepreciationAccountCode: str('1.2.01.010'),
      expenseAccountCode: str('5.2.01.012'), ...over });
    await expectStatus('el contador registra un activo fijo', await create(FA, 'fa1', conta, activo()), S.OK);
    await expectStatus('el admin también', await create(FA, 'fa2', admin, activo()), S.OK);
    await expectStatus('el vendedor NO registra activos', await create(FA, 'fa3', seller, activo()), S.DENIED);
    await expectStatus('el cajero NO registra activos', await create(FA, 'fa3', cashier, activo()), S.DENIED);
    await expectStatus('el admin de otra empresa NO', await create(FA, 'fa3', ajeno, activo()), S.DENIED);
    await expectStatus('el vendedor NO lee los activos', await req(`${FA}/fa1`, seller), S.DENIED);
    await expectStatus('un terreno: no se deprecia y va sin vida útil ni cuentas de depreciación',
      await create(FA, 'faT', conta, activo({ category: str('land'), depreciable: bool(false), usefulLifeMonths: int(0),
        accDepreciationAccountCode: str(''), expenseAccountCode: str('') })), S.OK);
    await expectStatus('uno en uso: con lo acumulado y hasta qué mes', await create(FA, 'faU', conta, activo({
      accumulatedDepreciation: num(300), remainingValue: num(900), depreciatedThroughMonthKey: str('2026-11') })), S.OK);

    const malos = {
      'acumulado sin decir hasta qué mes': { accumulatedDepreciation: num(300), remainingValue: num(900) },
      'un mes que no existe': { depreciatedThroughMonthKey: str('2026-13') },
      'valor en libros que no cuadra': { remainingValue: num(1000) },
      'más depreciado de lo depreciable': { accumulatedDepreciation: num(1190), remainingValue: num(10), depreciatedThroughMonthKey: str('2026-11') },
      'residual igual al costo': { residualValue: num(1200) },
      'sin vida útil': { usefulLifeMonths: int(0) },
      'sin cuenta de gasto': { expenseAccountCode: str('') },
      'costo cero': { acquisitionCost: num(0), remainingValue: num(0), residualValue: num(0) },
      'categoría inventada': { category: str('avion') },
      'con meses ya depreciados': { depreciatedMonths: list(['2026-11']) },
      'con último mes ya depreciado': { lastDepreciationMonthKey: str('2026-11') },
    };
    for (const [caso, over] of Object.entries(malos)) {
      await expectStatus(`activo fijo rechazado: ${caso}`, await create(FA, 'faMalo', admin, activo(over)), S.DENIED);
    }

    await expectStatus('sin meses depreciados se corrige el costo',
      await patch(`${FA}/fa1`, conta, { acquisitionCost: num(1500), remainingValue: num(1500) }), S.OK);
    await expectStatus('pero no solo el valor en libros',
      await patch(`${FA}/fa1`, conta, { remainingValue: num(1) }), S.DENIED);
    await expectStatus('sin meses depreciados se inactiva', await patch(`${FA}/fa1`, conta, { isActive: bool(false) }), S.OK);
    await expectStatus('nadie marca meses como depreciados',
      await patch(`${FA}/fa2`, admin, { depreciatedMonths: list(['2026-11']) }), S.DENIED);

    await seed(FA, 'faD', activo({ accumulatedDepreciation: num(30), remainingValue: num(1170),
      depreciatedMonths: list(['2026-11']), lastDepreciationMonthKey: str('2026-11') }));
    await expectStatus('ya depreciado: se cambian el nombre y la cuenta de gasto',
      await patch(`${FA}/faD`, conta, { name: str('Laptop gerencia'), expenseAccountCode: str('5.1.01.001') }), S.OK);
    for (const [caso, f] of Object.entries({
      'el costo': { acquisitionCost: num(1300), remainingValue: num(1270) },
      'la vida útil': { usefulLifeMonths: int(12) },
      'lo acumulado': { accumulatedDepreciation: num(0), remainingValue: num(1200) },
      'los meses hechos': { depreciatedMonths: { arrayValue: {} }, lastDepreciationMonthKey: str('') },
      'el estado': { isActive: bool(false) },
      'la cuenta de depreciación acumulada': { accDepreciationAccountCode: str('1.2.01.011') },
    })) {
      await expectStatus(`ya depreciado: NO se cambia ${caso}`, await patch(`${FA}/faD`, admin, f), S.DENIED);
    }
    const baja = { disposal: { mapValue: { fields: { kind: str('sale') } } } };
    await expectStatus('nadie da de baja con asiento desde el cliente', await patch(`${FA}/fa2`, admin, { ...baja, isActive: bool(false) }), S.DENIED);
    await expectStatus('ni lo registra ya dado de baja', await create(FA, 'faB', admin, activo(baja)), S.DENIED);
    await seed(FA, 'faV', activo({ ...baja, isActive: bool(false) }));
    await expectStatus('uno dado de baja no se reactiva', await patch(`${FA}/faV`, admin, { isActive: bool(true) }), S.DENIED);
    await expectStatus('ni se le borra la baja', await patch(`${FA}/faV`, admin, { disposal: nulo }), S.DENIED);
    await expectStatus('nadie borra un activo', await del(`${FA}/fa1`, admin), S.DENIED);

    await seed('companies/c1/journal_entries', 'jeDep', { status: str('posted'), type: str('depreciation'), periodId: str('y2026'), lines: linea(30) });
    await expectStatus('el asiento de depreciación no se anula suelto',
      await patch('companies/c1/journal_entries/jeDep', admin, anularAsiento()), S.DENIED);
  }

  report();
})();
