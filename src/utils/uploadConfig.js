export const ACCEPTED_FILES = {
  images:     '.jpg,.jpeg,.png,.gif,.webp,.svg',
  documents:  '.pdf',
  cad:        '.dxf,.dwg,.ifc',
  all:        '.jpg,.jpeg,.png,.gif,.webp,.svg,.pdf,.dxf,.dwg,.ifc',
};

export function getAcceptForContext(context) {
  switch (context) {
    case 'plan_import': return ACCEPTED_FILES.all;         // Structure Builder, BIM, QS
    case 'qs_import':   return ACCEPTED_FILES.all;         // QS components
    case 'bim_import':  return ACCEPTED_FILES.cad + ',' + ACCEPTED_FILES.images;
    case 'document':    return ACCEPTED_FILES.documents + ',' + ACCEPTED_FILES.images;
    default:            return ACCEPTED_FILES.all;
  }
}

export function routeUploadedFile(file, bimCore, callbacks) {
  // Routes file to correct engine based on extension
  const ext = (file?.name || '').split('.').pop().toLowerCase();
  if (['dxf'].includes(ext))      callbacks.onDXF?.(file, bimCore);
  else if (['dwg'].includes(ext)) callbacks.onDWG?.(file, bimCore);
  else if (['ifc'].includes(ext)) callbacks.onIFC?.(file, bimCore);
  else if (['pdf'].includes(ext)) callbacks.onPDF?.(file, bimCore);
  else                            callbacks.onImage?.(file, bimCore);
}
