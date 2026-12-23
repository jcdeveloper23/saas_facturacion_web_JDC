// Pruebas de storage.rules contra el emulador de Storage, con tokens sin firmar.
// Cubren el logo de la empresa (companies/{cid}/branding/), los XML importados,
// los roles de pago, las imágenes de artículos y los adjuntos de inventario.
//
// Los adjuntos de inventario leen los roles en Firestore (firestore.get desde
// storage.rules), así que hace falta también el emulador de Firestore. Con el
// firebase.json del repo (puertos por defecto 8080 y 9199):
//
//   firebase emulators:exec --only firestore,storage \
//     --project demo-facturaec "node test/rules/storage-test.js"
//
// Solo con Storage (firebase.storage-rules-test.json) los casos de roles de
// empresa se saltan: sin Firestore no hay de dónde leerlos.
const P=process.env.GCLOUD_PROJECT||'demo-facturaec', B=`${P}.appspot.com`, H=`http://${process.env.FIREBASE_STORAGE_EMULATOR_HOST||'127.0.0.1:9299'}`;
const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const now=()=>Math.floor(Date.now()/1000);
const tok=c=>`${b64({alg:'none',typ:'JWT'})}.${b64({iss:`https://securetoken.google.com/${P}`,aud:P,auth_time:now(),iat:now(),exp:now()+3600,sub:c.uid,user_id:c.uid,...c})}.`;
// Subida multipart, como el SDK: el emulador no toma el tipo de la cabecera de una
// subida simple (request.resource.contentType quedaba vacío y el logo se negaba).
const up=(path,t,type='image/png',size=100)=>{const bd='rules-test',meta=JSON.stringify({name:path,contentType:type});
 const body=Buffer.concat([Buffer.from(`--${bd}\r\nContent-Type: application/json; charset=utf-8\r\n\r\n${meta}\r\n--${bd}\r\nContent-Type: ${type}\r\n\r\n`),Buffer.alloc(size,1),Buffer.from(`\r\n--${bd}--`)]);
 return fetch(`${H}/v0/b/${B}/o?name=${encodeURIComponent(path)}`,{method:'POST',headers:{Authorization:`Bearer ${t}`,'Content-Type':`multipart/related; boundary=${bd}`,'X-Goog-Upload-Protocol':'multipart'},body});};
const del=(path,t)=>fetch(`${H}/v0/b/${B}/o/${encodeURIComponent(path)}`,{method:'DELETE',headers:{Authorization:`Bearer ${t}`}});
const get=(path,t)=>fetch(`${H}/v0/b/${B}/o/${encodeURIComponent(path)}?alt=media`,{headers:{Authorization:`Bearer ${t}`}});
const FS=process.env.FIRESTORE_EMULATOR_HOST;
const fsSeed=(path,id,perms)=>fetch(`http://${FS}/v1/projects/${P}/databases/(default)/documents/${path}?documentId=${id}`,{method:'POST',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},
 body:JSON.stringify({fields:{type:{stringValue:'system'},permissions:{arrayValue:{values:perms.map(v=>({stringValue:v}))}}}})});
let ok=0,n=0;const ex=async(name,p,s)=>{const r=await p;n++;const g=r.status===s;ok+=g;console.log(`${g?'OK  ':'FAIL'} ${name} [${r.status}, esperado ${s}]`)};
(async()=>{
 const admin=tok({uid:'a',companyId:'c1',role:'admin'}), cashier=tok({uid:'b',companyId:'c1',role:'cashier'}), other=tok({uid:'o',companyId:'c2',role:'admin'});
 await ex('admin sube PNG a branding', up('companies/c1/branding/logo.png',admin),200);
 await ex('admin sube JPG a branding', up('companies/c1/branding/logo.jpg',admin,'image/jpeg'),200);
 await ex('cajero lee el logo', get('companies/c1/branding/logo.png',cashier),200);
 await ex('cajero NO sube', up('companies/c1/branding/logo.png',cashier),403);
 await ex('admin de otra empresa NO sube', up('companies/c1/branding/logo.png',other),403);
 await ex('admin de otra empresa NO lee', get('companies/c1/branding/logo.png',other),403);
 await ex('admin NO sube un PDF', up('companies/c1/branding/logo.pdf',admin,'application/pdf'),403);
 await ex('admin NO sube > 2 MB', up('companies/c1/branding/logo.png',admin,'image/png',2*1024*1024+1),403);
 await ex('cajero NO borra', del('companies/c1/branding/logo.jpg',cashier),403);
 await ex('admin borra', del('companies/c1/branding/logo.jpg',admin),204);
 // XML de comprobantes importados: solo lo escribe importInvoices.
 await fetch(`${H}/v0/b/${B}/o?name=${encodeURIComponent('companies/c1/imported-xml/clave1.xml')}`,{method:'POST',headers:{Authorization:'Bearer owner','Content-Type':'application/xml'},body:'<factura/>'});
 await ex('cajero lee el XML importado', get('companies/c1/imported-xml/clave1.xml',cashier),200);
 await ex('otra empresa NO lee el XML importado', get('companies/c1/imported-xml/clave1.xml',other),403);
 await ex('ni el admin sube un XML importado', up('companies/c1/imported-xml/clave2.xml',admin,'application/xml'),403);
 await ex('ni el admin borra un XML importado', del('companies/c1/imported-xml/clave1.xml',admin),403);
 // Roles de pago (nómina, PLAN_NOMINA.md §5.5): nadie desde el navegador; el PDF sale en base64 de getPayslipPdf.
 const conta=tok({uid:'t',companyId:'c1',role:'accountant'}), sa=tok({uid:'s',role:'super_admin'});
 await fetch(`${H}/v0/b/${B}/o?name=${encodeURIComponent('companies/c1/payroll/2026-11/rol1.pdf')}`,{method:'POST',headers:{Authorization:'Bearer owner','Content-Type':'application/pdf'},body:'%PDF'});
 for (const [q,t] of [['admin',admin],['contador',conta],['cajero',cashier],['super admin',sa],['otra empresa',other]]) {
  await ex(`${q} NO lee un rol de pago`, get('companies/c1/payroll/2026-11/rol1.pdf',t),403);
  await ex(`${q} NO sube un rol de pago`, up('companies/c1/payroll/2026-11/rol2.pdf',t,'application/pdf'),403);
 }
 // Imágenes de artículos y combos: borrar va aparte de subir (en un delete no hay request.resource).
 const seller=tok({uid:'v',companyId:'c1',role:'seller'});
 await ex('vendedor sube la imagen de un combo', up('companies/c1/products/cmb1/main.jpg',seller,'image/jpeg'),200);
 await ex('vendedor NO sube una imagen de 2 MB', up('companies/c1/products/cmb1/big.jpg',seller,'image/jpeg',2*1024*1024),403);
 await ex('vendedor NO sube un PDF como imagen', up('companies/c1/products/cmb1/x.pdf',seller,'application/pdf'),403);
 await ex('cajero NO borra la imagen', del('companies/c1/products/cmb1/main.jpg',cashier),403);
 await ex('admin de otra empresa NO borra la imagen', del('companies/c1/products/cmb1/main.jpg',other),403);
 await ex('vendedor borra la imagen de un combo', del('companies/c1/products/cmb1/main.jpg',seller),204);
 await up('companies/c1/products/cmb1/main.png',admin);
 await ex('admin borra la imagen de un artículo', del('companies/c1/products/cmb1/main.png',admin),204);
 // Adjuntos de documentos de inventario (Conectate, 2026-12-23).
 const sd='companies/c1/stock-documents/sd1';
 await ex('admin adjunta un PDF a un documento de inventario', up(`${sd}/1_factura.pdf`,admin,'application/pdf'),200);
 await ex('admin adjunta un Excel', up(`${sd}/2_lista.xlsx`,admin,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),200);
 await ex('admin adjunta 10 MB justos', up(`${sd}/3_scan.pdf`,admin,'application/pdf',10*1024*1024),200);
 await ex('admin NO adjunta más de 10 MB', up(`${sd}/4_grande.pdf`,admin,'application/pdf',10*1024*1024+1),403);
 // Por la matriz (sin roles de empresa en c1): el vendedor tiene stock.create y stock.edit; cajero y contador, solo ver.
 await ex('vendedor por defecto NO adjunta (sin inventario por defecto)', up(`${sd}/5_v.pdf`,seller,'application/pdf'),403);
 await ex('contador por defecto NO adjunta', up(`${sd}/6_c.pdf`,conta,'application/pdf'),403);
 await ex('cajero por defecto NO adjunta', up(`${sd}/6_k.pdf`,cashier,'application/pdf'),403);
 await ex('admin de otra empresa NO adjunta', up(`${sd}/7_o.pdf`,other,'application/pdf'),403);
 await ex('super admin adjunta', up(`${sd}/8_sa.pdf`,sa,'application/pdf'),200);
 await ex('admin NO sobrescribe un adjunto', up(`${sd}/1_factura.pdf`,admin,'application/pdf'),403);
 await ex('cajero lee el adjunto', get(`${sd}/1_factura.pdf`,cashier),200);
 await ex('otra empresa NO lee el adjunto', get(`${sd}/1_factura.pdf`,other),403);
 await ex('cajero por defecto NO borra un adjunto', del(`${sd}/2_lista.xlsx`,cashier),403);
 await ex('contador por defecto NO borra un adjunto', del(`${sd}/2_lista.xlsx`,conta),403);
 await ex('admin de otra empresa NO borra un adjunto', del(`${sd}/2_lista.xlsx`,other),403);
 await ex('admin borra un adjunto', del(`${sd}/2_lista.xlsx`,admin),204);
 await ex('super admin borra un adjunto', del(`${sd}/8_sa.pdf`,sa),204);
 await ex('vendedor por defecto NO borra un adjunto', del(`${sd}/5_v.pdf`,seller),403);
 // Roles de empresa (companies/c5/roles), leídos de Firestore (2026-12-23).
 if (FS) {
  await fsSeed('companies/c5/roles','cashier',['stock.view','stock.edit']);
  await fsSeed('companies/c5/roles','accountant',['stock.view','stock.create']);
  await fsSeed('companies/c5/roles','seller',['stock.view']);
  await fsSeed('roles','bodeguero',['stock.view','stock.create']);
  const sd5='companies/c5/stock-documents/sd1';
  const k5=tok({uid:'k5',companyId:'c5',role:'cashier'}), t5=tok({uid:'t5',companyId:'c5',role:'accountant'});
  const v5=tok({uid:'v5',companyId:'c5',role:'seller'}), a5=tok({uid:'a5',companyId:'c5',role:'admin'});
  const b1=tok({uid:'b1',companyId:'c1',role:'bodeguero'});
  await ex('cajero con stock.edit (rol de empresa) adjunta', up(`${sd5}/1_k.pdf`,k5,'application/pdf'),200);
  await ex('contador con stock.create (rol de empresa) adjunta', up(`${sd5}/2_t.pdf`,t5,'application/pdf'),200);
  await ex('vendedor al que le quitaron el permiso NO adjunta', up(`${sd5}/3_v.pdf`,v5,'application/pdf'),403);
  await ex('rol de plataforma con stock.create adjunta', up(`companies/c1/stock-documents/sd1/9_b.pdf`,b1,'application/pdf'),200);
  await ex('contador con solo stock.create NO borra', del(`${sd5}/1_k.pdf`,t5),403);
  await ex('vendedor sin permiso NO borra', del(`${sd5}/1_k.pdf`,v5),403);
  await ex('cajero con stock.edit borra', del(`${sd5}/2_t.pdf`,k5),204);
  await ex('admin de la empresa borra (sin leer roles)', del(`${sd5}/1_k.pdf`,a5),204);
  await ex('cajero con permiso en c5 NO adjunta en c1', up(`${sd}/9_k5.pdf`,k5,'application/pdf'),403);
 } else console.log('(sin FIRESTORE_EMULATOR_HOST: se saltan los casos de roles de empresa)');
 console.log(`\n${ok}/${n} casos OK`); if(ok!==n) process.exitCode=1;
})();
