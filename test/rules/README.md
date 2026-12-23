# Pruebas de las reglas de Firestore

Comprueban `firestore.rules` contra el emulador, con tokens sin firmar para
simular cada rol (admin, accountant, seller, cashier, read_only, channel_admin,
super_admin).

```bash
# Requiere Java 21 o superior (lo exige el emulador de firebase-tools).
# Aviso, solo si tu Java por defecto es menor que 21: instala `brew install openjdk@21`
# (no cambia el de la máquina) y antepón al comando:
#   JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=/opt/homebrew/opt/openjdk@21/bin:$PATH
firebase emulators:exec -c firebase.rules-test.json --only firestore \
  --project demo-facturaec "node test/rules/test.js"
```

Usan su propia configuración (`firebase.rules-test.json`, en la raíz, puerto **8181**) para no
tocar el `firebase.json` del repo, del que dependen los scripts de siembra con
emulador (puerto 8080).

**Las reglas se suman (OR).** Toda colección con `match` propio tiene que estar
excluida de la regla por defecto `match /{collection}/{id}`; si no, esa regla
—que deja escribir a admin, seller y cashier— anula sus restricciones. Las
pruebas de «protecciones» fijan justamente eso.

## Storage

`storage.rules` tiene sus propias pruebas (el logo de la empresa en
`companies/{cid}/branding/`, imágenes de artículos, adjuntos de inventario y
archivos solo del servidor). Suben en multipart, como el SDK: en una subida
simple el emulador deja `request.resource.contentType` vacío, con su configuración (`firebase.storage-rules-test.json`,
puerto **9299**):

```bash
firebase emulators:exec --only firestore,storage \
  --project demo-facturaec "node test/rules/storage-test.js"
```

Desde el 2026-12-23 los adjuntos de inventario leen los roles en Firestore
(`firestore.get()` desde `storage.rules`, igual que `hasStockPerm()` de
`firestore.rules`), así que hacen falta **los dos** emuladores. Con el
`firebase.json` del repo (puertos por defecto 8080 y 9199): la configuración
propia no puede apuntar a reglas fuera de su carpeta. Solo con Storage
(`-c firebase.storage-rules-test.json --only storage`) fallan los casos que leen
roles.

## Permisos de inventario por rol

Las reglas de inventario (`stock-documents`, `stock-transfers`,
`counters/stockDocuments`, `products/{id}/stocks`, `stock-movements`, la parte
de stock de `products` y `cost-recalc-jobs`) dejan al admin y al rol que tenga
el permiso (`stock.create`, `stock.edit`, `stock.delete`) según
`companies/{cid}/roles/{rol}` → `roles/{rol}` (solo tipo `system`) → matriz por
defecto. Las pruebas «permisos de inventario» recorren cada acción con cada
rol, y las de «transacción de 150 líneas» comprueban el límite de 20
`get()`/`exists()` por transacción (el emulador lo aplica).
