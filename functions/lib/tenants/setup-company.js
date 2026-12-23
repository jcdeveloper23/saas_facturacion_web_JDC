"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.setupCompany = void 0;
const https_1 = require("firebase-functions/v2/https");
const sri_vat_codes_1 = require("../utils/sri-vat-codes");
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-admin/firestore");
const establishments_1 = require("../utils/establishments");
const channels_1 = require("../utils/channels");
/**
 * Roles de empresa sembrados en companies/{companyId}/roles al crear una empresa.
 * Espejo de COMPANY_DEFAULT_ROLES en roles.service.ts (frontend).
 * super_admin y admin NO se incluyen — son roles de plataforma global (/roles).
 */
const COMPANY_DEFAULT_ROLES = [
    {
        code: 'seller', name: 'Vendedor', level: 2, type: 'system',
        description: 'Gestiona clientes, facturas, cotizaciones y pedidos.',
        color: '#0dcaf0', icon: 'cilCart', isDefault: true, state: true,
        permissions: [
            'customers.view', 'customers.create', 'customers.edit',
            'suppliers.view', 'suppliers.create', 'suppliers.edit',
            'products.view', 'products.create', 'products.edit',
            'invoices.view', 'invoices.create', 'invoices.edit',
            'quotes.view', 'quotes.create', 'quotes.edit',
            'orders.view', 'orders.create', 'orders.edit',
            'purchases.view', 'purchases.create', 'purchases.edit',
            // Sin inventario, ni verlo (2026-12-23): se da en Perfiles y roles.
            'personas.view', 'personas.create', 'personas.edit',
            'sri.view', 'settings.view',
            'team_management.view', 'team_management.create', 'team_management.edit',
        ],
    },
    {
        code: 'accountant', name: 'Contador', level: 2, type: 'system',
        description: 'Gestiona documentos fiscales (retenciones, notas de débito, compras) y contabilidad.',
        color: '#6f42c1', icon: 'cilSpreadsheet', isDefault: true, state: true,
        permissions: [
            'purchases.view', 'purchases.create', 'purchases.edit', 'purchases.delete',
            'retentions.view', 'retentions.create', 'retentions.edit', 'retentions.delete',
            'debit_notes.view', 'debit_notes.create', 'debit_notes.edit', 'debit_notes.delete',
            'accounting.view', 'accounting.create', 'accounting.edit',
            'invoices.view', 'customers.view',
            // Da de alta proveedores y el artículo de sus compras (2026-10-07).
            'products.view', 'products.create',
            'suppliers.view', 'suppliers.create', 'suppliers.edit',
            // Ve Inventario (2026-12-23); moverlo se da en Perfiles y roles.
            'stock.view',
            'sri.view', 'settings.view',
            // Nómina (PLAN_NOMINA.md D-N2, §6.4): ve, abre, recalcula y aprueba.
            'payroll.view', 'payroll.create', 'payroll.edit',
        ],
    },
    {
        code: 'cashier', name: 'Cajero', level: 3, type: 'system',
        description: 'Opera el punto de venta, emite facturas y consulta inventario.',
        color: '#198754', icon: 'cilCash', isDefault: true, state: true,
        permissions: [
            // Crea clientes, proveedores y artículos (2026-10-08); no los edita.
            'customers.view', 'customers.create',
            'suppliers.view', 'suppliers.create',
            'personas.view', 'personas.create',
            'products.view', 'products.create',
            'invoices.view', 'invoices.create',
            'pos.view', 'pos.create',
            'stock.view', 'settings.view', 'team_management.view',
        ],
    },
    {
        code: 'read_only', name: 'Solo Lectura', level: 4, type: 'system',
        description: 'Acceso de consulta a todos los módulos. No puede crear ni modificar datos.',
        color: '#6c757d', icon: 'cilLockLocked', isDefault: true, state: true,
        permissions: [
            'customers.view', 'suppliers.view', 'products.view',
            'invoices.view', 'quotes.view', 'orders.view',
            'purchases.view', 'stock.view', 'pos.view',
            'sri.view', 'settings.view', 'team_management.view',
        ],
    },
];
/**
 * setupCompany
 *
 * Called by super-admin when creating a new tenant.
 * Reads default data from /platform/defaults (managed by super-admin UI).
 * Falls back to hardcoded values if platform defaults are not configured.
 *
 * Creates:
 *   - The /companies/{companyId} document
 *   - Default warehouses (from platform/defaults/warehouses)
 *   - Default tax rates (from platform/defaults/taxRates)
 *   - Default payment terms (from platform/defaults/paymentTerms)
 *   - Default document series (from platform/defaults/documentSeries)
 *   - Default configuration/general document
 *
 * Returns: { companyId }
 */
exports.setupCompany = (0, https_1.onCall)(async (request) => {
    // Canal: un channel_admin da de alta siempre en el suyo; el super admin de
    // plataforma puede indicar uno. Lanza si el rol no alcanza. Ver utils/channels.ts.
    const caller = (0, channels_1.readCaller)(request);
    const data = request.data;
    if (!data.name || !data.taxId || !data.planId) {
        throw new https_1.HttpsError('invalid-argument', 'name, taxId and planId are required.');
    }
    const channelId = (0, channels_1.resolveChannelForNewCompany)(caller, data.channelId);
    console.log('[setupCompany] Canal de la empresa:', channelId, '| llamador:', caller.uid);
    const db = admin.firestore();
    const now = firestore_1.Timestamp.now();
    await (0, channels_1.assertCallerChannelActive)(db, caller);
    // ── Un RUC = una empresa en toda la plataforma ────────────────────────────
    // Sin esto, cada canal ve solo sus empresas y puede crear el mismo RUC otra vez
    // (pasó el 2026-11-06: 0190434990001 quedó en conecta-app y en mi-buseta).
    // A otro canal no se le dice el id ni el canal de la empresa existente.
    const taxId = String(data.taxId).trim();
    const sameTaxId = await db.collection('companies').where('taxId', '==', taxId).limit(1).get();
    if (!sameTaxId.empty) {
        const existing = sameTaxId.docs[0];
        const sameChannel = existing.get('channelId') === channelId;
        console.warn('[setupCompany] RUC ya registrado:', taxId, '| empresa:', existing.id, '| canal:', existing.get('channelId'));
        throw new https_1.HttpsError('already-exists', sameChannel
            ? `Ya existe una empresa con el RUC ${taxId} (${existing.id}).`
            : `El RUC ${taxId} ya tiene una empresa en la plataforma. Comuníquese con soporte.`, sameChannel ? { companyId: existing.id, sameChannel: true } : { sameChannel: false });
    }
    // ── Load plan data (if planId provided) ────────────────────────────────────
    let planLimits = null;
    let planFeatures = null;
    let includedPackages = [];
    let includedModules = [];
    // El nombre del plan sale del plan, no del payload: quien llama puede mandar
    // solo el id, y un planName vacío deja la empresa «sin plan» en toda pantalla
    // que lo muestre (pasó el 2026-09-21). Así lo hace ya assignPlanToCompany.
    let planName = data.planName ?? '';
    if (data.planId) {
        const planSnap = await db.doc(`plans/${data.planId}`).get();
        if (planSnap.exists) {
            const plan = planSnap.data();
            // Un plan solo se vende en su propio canal: cruzarlos rompe el cobro.
            (0, channels_1.assertPlanMatchesCompany)(plan['channelId'], channelId);
            planLimits = plan['limits'] ?? null;
            planFeatures = plan['features'] ?? null;
            includedPackages = plan['includedPackages'] ?? [];
            planName = plan['name'] || planName;
            // Resolver módulos desde los paquetes del plan (igual que assignPlanToCompany en el frontend)
            if (includedPackages.length > 0) {
                const pkgsSnap = await db.collection('plugin-packages').get();
                const allPkgs = pkgsSnap.docs.map(d => ({ ...d.data() }));
                includedModules = [
                    ...new Set(allPkgs
                        .filter((p) => includedPackages.includes(p['code']))
                        .flatMap((p) => p['modules'] ?? []))
                ];
            }
            console.log('[setupCompany] Plan cargado:', data.planId, '| packages:', includedPackages.length, '| modules:', includedModules.length);
        }
        else {
            console.warn('[setupCompany] planId no encontrado en /plans:', data.planId);
        }
    }
    // ── Load platform defaults ─────────────────────────────────────────────────
    console.log('[setupCompany] Loading platform defaults from Firestore...');
    const [configSnap, taxRatesSnap, paymentTermsSnap, seriesSnap, warehousesSnap, currenciesSnap, countriesSnap, sriConfigSnap] = await Promise.all([
        db.doc('platform/defaults').get(),
        db.collection('platform/defaults/taxRates').get(),
        db.collection('platform/defaults/paymentTerms').get(),
        db.collection('platform/defaults/documentSeries').get(),
        db.collection('platform/defaults/warehouses').get(),
        db.collection('platform/defaults/currencies').get(),
        db.collection('platform/defaults/countries').get(),
        db.doc('platform/defaults/sriConfig/data').get(),
    ]);
    console.log('[setupCompany] platform/defaults doc exists:', configSnap.exists, '| data:', JSON.stringify(configSnap.data() ?? null));
    console.log('[setupCompany] taxRates:', taxRatesSnap.size, '| paymentTerms:', paymentTermsSnap.size, '| documentSeries:', seriesSnap.size, '| warehouses:', warehousesSnap.size, '| currencies:', currenciesSnap.size, '| countries:', countriesSnap.size, '| sriConfig:', sriConfigSnap.exists ? 'found' : 'not found');
    const platformConfig = configSnap.exists ? configSnap.data() : {};
    const country = platformConfig['country'] ?? 'Ecuador';
    const defaultCurrency = platformConfig['defaultCurrency'] ?? 'USD';
    const defaultVatRate = platformConfig['defaultVatRate'] ?? 15;
    console.log(`[setupCompany] config resolved — country: ${country}, currency: ${defaultCurrency}, vatRate: ${defaultVatRate}`);
    const taxRates = !taxRatesSnap.empty
        ? (console.log('[setupCompany] taxRates: Firestore'), taxRatesSnap.docs.map(d => d.data()).filter(d => d['isActive'] !== false))
        // Respaldo con los códigos de la tabla 17 (2026-10-06): antes 15 % → '3'
        // (14 %), 0 % → '2' (12 %) y «Exento» con el 6, que es «no objeto».
        : (console.log('[setupCompany] taxRates: HARDCODED fallback'), sri_vat_codes_1.DEFAULT_COMPANY_TAX_RATES.map((t) => ({ ...t })));
    const paymentTerms = !paymentTermsSnap.empty
        ? (console.log('[setupCompany] paymentTerms: Firestore'), paymentTermsSnap.docs.map(d => d.data()).filter(d => d['isActive'] !== false))
        : (console.log('[setupCompany] paymentTerms: HARDCODED fallback'), [
            { code: 'CASH', name: 'Contado', days: 0 },
            { code: 'D30', name: '30 días', days: 30 },
            { code: 'D60', name: '60 días', days: 60 },
            { code: 'D90', name: '90 días', days: 90 },
        ]);
    const documentSeries = !seriesSnap.empty
        ? (console.log('[setupCompany] documentSeries: Firestore'), seriesSnap.docs.map(d => d.data()).filter(d => d['isActive'] !== false))
        : (console.log('[setupCompany] documentSeries: HARDCODED fallback'), [
            { code: '001', name: 'Serie Facturas', documentType: 'invoice' },
            { code: '001', name: 'Serie Notas de Débito', documentType: 'debitNote' },
            { code: '001', name: 'Serie Retenciones', documentType: 'retention' },
            { code: '001', name: 'Serie Presupuestos', documentType: 'quote' },
            { code: '001', name: 'Serie Pedidos', documentType: 'order' },
        ]);
    const warehouses = !warehousesSnap.empty
        ? (console.log('[setupCompany] ✅ warehouses: Firestore'), warehousesSnap.docs.map(d => d.data()).filter(d => d['isActive'] !== false))
        : (console.warn('[setupCompany] ⚠️ warehouses: HARDCODED fallback! Check platform/defaults/warehouses'), [
            { code: 'BOD-01', name: 'Bodega Principal', isMain: true },
        ]);
    const currencies = !currenciesSnap.empty
        ? (console.log('[setupCompany] currencies: Firestore'), currenciesSnap.docs.map(d => d.data()).filter(d => d['isActive'] !== false))
        : (console.log('[setupCompany] currencies: HARDCODED fallback'), [
            { code: 'USD', name: 'DÓLARES EE.UU.', symbol: '$', isoCode: '840', buyRate: 1, sellRate: 1, isDefault: true },
        ]);
    const countries = !countriesSnap.empty
        ? (console.log('[setupCompany] countries: Firestore'), countriesSnap.docs.map(d => d.data()).filter(d => d['isActive'] !== false))
        : (console.log('[setupCompany] countries: HARDCODED fallback'), [
            { code2: 'EC', code3: 'ECU', name: 'Ecuador' },
        ]);
    // ── Create admin user if requested ────────────────────────────────────────
    const auth = admin.auth();
    let adminUid = null;
    if (data.adminPassword) {
        if (!data.email) {
            throw new https_1.HttpsError('invalid-argument', 'Email is required to create an admin user.');
        }
        try {
            const userRecord = await auth.createUser({
                email: data.email,
                password: data.adminPassword,
                displayName: data.name
            });
            adminUid = userRecord.uid;
        }
        catch (err) {
            if (err.code === 'auth/email-already-exists') {
                throw new https_1.HttpsError('already-exists', 'El email corporativo ya está registrado como usuario.');
            }
            throw new https_1.HttpsError('internal', `Error al crear administrador: ${err.message}`);
        }
    }
    // ── Create company document ────────────────────────────────────────────────
    const companyRef = db.collection('companies').doc();
    const companyId = companyRef.id;
    const batch = db.batch();
    const { adminPassword, ...companyDataToSave } = data;
    batch.set(companyRef, {
        ...companyDataToSave,
        // Van después del spread a propósito: el canal sale del token y el nombre
        // del plan, del plan; ninguno se toma del payload.
        channelId,
        planName,
        subscriptionStart: now,
        subscriptionEnd: data.subscriptionEnd
            ? firestore_1.Timestamp.fromDate(new Date(data.subscriptionEnd))
            : firestore_1.Timestamp.fromMillis(Date.now() + 30 * 24 * 60 * 60 * 1000),
        planLimits,
        planFeatures,
        enabledPackages: includedPackages,
        enabledModules: includedModules,
        totalPersonasActive: 0,
        totalCustomersActive: 0,
        totalProductsActive: 0,
        totalWarehousesActive: 0,
        totalUsersActive: 0,
        totalCustomRoles: 0,
        totalCostCenters: 0,
        totalActiveProjects: 0,
        usageTotalsUpdatedAt: admin.firestore.Timestamp.now(),
        createdAt: now,
        updatedAt: now
    });
    // ── configuration/sri ─────────────────────────────────────────────────────
    // ── establishments/{código} ───────────────────────────────────────────────
    // La matriz nace con la empresa, con el establecimiento y punto de emisión de
    // sus datos SRI. Es de donde sale <dirEstablecimiento> de cada comprobante.
    const mainEstablishment = (0, establishments_1.buildMainEstablishment)({
        establishment: data.sri?.establishment,
        emissionPoint: data.sri?.emissionPoint,
        address: data.fiscalAddress,
        city: data.city,
        phone: data.phone,
        now,
        createdBy: caller.uid,
    });
    batch.set(db.doc(`companies/${companyId}/establishments/${mainEstablishment.id}`), mainEstablishment.data);
    const sriConfigRef = db.doc(`companies/${companyId}/configuration/sri`);
    batch.set(sriConfigRef, {
        razonSocial: data.sri?.businessName || data.name,
        nombreComercial: '',
        direccionMatriz: data.fiscalAddress || '',
        direccionEstablecimiento: data.fiscalAddress || '',
        telefono: data.phone || '',
        correo: data.email || '',
        obligadoContabilidad: data.sri?.accountingRequired ? 'SI' : 'NO',
        contribuyenteEspecial: data.sri?.contribuyenteEspecial || '',
        additionalInfoFields: [],
        updatedAt: now,
        updatedBy: caller.uid
    });
    // ── configuration/general ──────────────────────────────────────────────────
    const configRef = db.doc(`companies/${companyId}/configuration/general`);
    batch.set(configRef, {
        companyName: data.name,
        taxId: data.taxId,
        fiscalAddress: data.fiscalAddress,
        city: data.city,
        country,
        phone: data.phone,
        email: data.email,
        defaultCurrency,
        vatRate: defaultVatRate,
        fiscalYear: new Date().getFullYear(),
        updatedAt: now,
        updatedBy: caller.uid
    });
    // ── Warehouses ─────────────────────────────────────────────────────────────
    for (const w of warehouses) {
        const ref = db.collection(`companies/${companyId}/warehouses`).doc();
        batch.set(ref, {
            code: w['code'],
            name: w['name'],
            isMain: w['isMain'] ?? false,
            address: data.fiscalAddress,
            city: data.city,
            isActive: true,
            createdAt: now, updatedAt: now,
            createdBy: caller.uid, updatedBy: caller.uid
        });
    }
    // ── Tax rates ──────────────────────────────────────────────────────────────
    for (const tax of taxRates) {
        const ref = db.collection(`companies/${companyId}/taxRates`).doc();
        batch.set(ref, {
            code: tax['code'],
            name: tax['name'],
            rate: tax['rate'],
            sriCode: tax['sriCode'],
            isDefault: tax['isDefault'] ?? false,
            isActive: true,
            createdAt: now, updatedAt: now,
            createdBy: caller.uid, updatedBy: caller.uid
        });
    }
    // ── Payment terms ──────────────────────────────────────────────────────────
    for (const term of paymentTerms) {
        const ref = db.collection(`companies/${companyId}/paymentTerms`).doc();
        batch.set(ref, {
            code: term['code'],
            name: term['name'],
            days: term['days'],
            isActive: true,
            createdAt: now, updatedAt: now,
            createdBy: caller.uid, updatedBy: caller.uid
        });
    }
    // ── Document series ────────────────────────────────────────────────────────
    for (const s of documentSeries) {
        const ref = db.collection(`companies/${companyId}/documentSeries`).doc();
        batch.set(ref, {
            code: s['code'],
            name: s['name'],
            documentType: s['documentType'],
            establishment: data.sri?.establishment || '001',
            emissionPoint: data.sri?.emissionPoint || '001',
            isActive: true,
            createdAt: now, updatedAt: now,
            createdBy: caller.uid, updatedBy: caller.uid
        });
    }
    // ── Currencies ─────────────────────────────────────────────────────────────
    for (const c of currencies) {
        // Use currency code as doc ID (same convention as platform defaults)
        const ref = db.doc(`companies/${companyId}/currencies/${c['code']}`);
        batch.set(ref, {
            code: c['code'],
            name: c['name'],
            symbol: c['symbol'],
            isoCode: c['isoCode'] ?? '',
            buyRate: c['buyRate'] ?? 1,
            sellRate: c['sellRate'] ?? 1,
            isDefault: c['isDefault'] ?? false,
            isActive: true,
            createdAt: now, updatedAt: now,
            createdBy: caller.uid, updatedBy: caller.uid
        });
    }
    // ── Admin user record ──────────────────────────────────────────────────────
    // Path: companies/{companyId}/company-users/{uid} (mismo patrón que createCompanyUser)
    // platformRole 'admin' se setea aquí — es el único usuario de empresa con este rol
    // creado directamente; los siguientes usuarios se crean vía createCompanyUser CF.
    if (adminUid) {
        batch.set(db.doc(`companies/${companyId}/company-users/${adminUid}`), {
            uid: adminUid,
            email: data.email,
            displayName: data.name,
            platformRole: 'admin',
            companyId,
            isActive: true,
            createdAt: now,
            updatedAt: now,
            createdBy: caller.uid,
        });
    }
    await batch.commit();
    console.log('[setupCompany] batch 1 committed (company + settings)');
    // ── Countries (separate batch — can be 200+ docs) ──────────────────────────
    // Firestore batch limit is 500 ops; split into chunks of 400 to be safe
    const CHUNK = 400;
    for (let i = 0; i < countries.length; i += CHUNK) {
        const chunk = countries.slice(i, i + CHUNK);
        const countryBatch = db.batch();
        for (const c of chunk) {
            // Use code2 (2-letter ISO) as doc ID for easy lookup
            const docId = (c['code2'] || c['code3'] || '').toUpperCase();
            if (!docId)
                continue;
            countryBatch.set(db.doc(`companies/${companyId}/countries/${docId}`), {
                code2: (c['code2'] || '').toUpperCase(),
                code3: (c['code3'] || '').toUpperCase(),
                name: c['name'],
                isActive: true,
                createdAt: now, updatedAt: now,
                createdBy: caller.uid, updatedBy: caller.uid
            });
        }
        await countryBatch.commit();
        console.log(`[setupCompany] countries batch committed — chunk ${i / CHUNK + 1}, ${chunk.length} docs`);
    }
    if (adminUid) {
        await auth.setCustomUserClaims(adminUid, { companyId, role: 'admin' });
    }
    // ── Seed company roles ────────────────────────────────────────────────────
    // Siembra seller, accountant, cashier, read_only en companies/{companyId}/roles.
    // super_admin y admin son roles globales de plataforma (/roles) — no se repiten aquí.
    const rolesBatch = db.batch();
    for (const roleData of COMPANY_DEFAULT_ROLES) {
        rolesBatch.set(db.doc(`companies/${companyId}/roles/${roleData.code}`), { ...roleData, createdAt: now, updatedAt: now, createdBy: caller.uid });
    }
    await rolesBatch.commit();
    console.log(`[setupCompany] Company roles seeded: ${COMPANY_DEFAULT_ROLES.map(r => r.code).join(', ')}`);
    return { companyId };
});
//# sourceMappingURL=setup-company.js.map