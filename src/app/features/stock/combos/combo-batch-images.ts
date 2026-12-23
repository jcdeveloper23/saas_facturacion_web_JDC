import { ProductImageService } from '../../products/services/product-image.service';
import { comboImageMap } from './combo-details';
import { ComboProduct } from './combo.model';
import { CombosService } from './combos.service';

export interface BatchImagesResult { uploaded: number; unmatched: string[]; failed: string[]; }

/**
 * «Imágenes por lote» (réplica de `combo_batch_images.dart`): cada archivo va
 * al combo cuyo código es el nombre del archivo (`DESAY1.jpg` → DESAY1, sin
 * importar mayúsculas). Reemplaza la imagen principal; las demás se conservan.
 */
export async function uploadComboImagesInBatch(
  files: File[], combos: ComboProduct[], images: ProductImageService, svc: CombosService,
  onProgress: (text: string) => void,
): Promise<BatchImagesResult> {
  const bySku = new Map(combos.map(c => [c.sku.trim().toUpperCase(), c]));
  const r: BatchImagesResult = { uploaded: 0, unmatched: [], failed: [] };
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    onProgress(`${i + 1} de ${files.length}`);
    const dot = f.name.lastIndexOf('.');
    const code = (dot > 0 ? f.name.slice(0, dot) : f.name).trim().toUpperCase();
    const combo = bySku.get(code);
    if (!combo) { r.unmatched.push(f.name); continue; }
    const invalid = images.validate(f);
    if (invalid) { r.failed.push(`${f.name}: ${invalid}`); continue; }
    try {
      const url = await images.upload(combo.id, f, () => {});
      await svc.update(combo.id, comboImageMap({ ...combo.details, imageUrl: url }));
      r.uploaded++;
    } catch (e: any) {
      r.failed.push(`${f.name}: ${e?.message ?? e}`);
    }
  }
  return r;
}

export function batchSummary(r: BatchImagesResult): string {
  return [
    `${r.uploaded} imagen(es) subida(s).`,
    r.unmatched.length ? `Sin combo con ese código: ${r.unmatched.join(', ')}.` : '',
    r.failed.length ? `No se subieron: ${r.failed.join('; ')}.` : '',
  ].filter(Boolean).join(' ');
}
