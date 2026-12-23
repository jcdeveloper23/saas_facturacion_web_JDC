import { Injectable, inject } from '@angular/core';
import {
  Firestore, collection, doc, CollectionReference, DocumentReference, DocumentData
} from '@angular/fire/firestore';

import { TenantService } from '../../../core/services/tenant.service';

/** Referencias a `companies/{cid}/…` de la empresa activa. */
@Injectable({ providedIn: 'root' })
export class InventoryDb {
  readonly firestore = inject(Firestore);
  private tenant = inject(TenantService);

  get companyId(): string {
    const id = this.tenant.companyId;
    if (!id) throw new Error('No hay una empresa activa.');
    return id;
  }

  company(): DocumentReference<DocumentData> {
    return doc(this.firestore, `companies/${this.companyId}`);
  }

  col(name: string): CollectionReference<DocumentData> {
    return collection(this.firestore, `companies/${this.companyId}/${name}`);
  }

  ref(name: string, id: string): DocumentReference<DocumentData> {
    return doc(this.firestore, `companies/${this.companyId}/${name}/${id}`);
  }
}
