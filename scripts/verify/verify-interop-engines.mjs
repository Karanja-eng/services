// scripts/verify/verify-interop-engines.mjs
import * as cadCompat from '../../src/components/interop/compat/cadSimpleViewer.js';
import * as webIfcCompat from '../../src/components/interop/compat/webIfc.js';
import * as thatOpenCompat from '../../src/components/interop/compat/thatOpenComponents.js';
import * as thatOpenFrontCompat from '../../src/components/interop/compat/thatOpenComponentsFront.js';

console.log('--- Verifying CAD Engine (MLightCAD) ---');
console.log('cadEngineStatus:', cadCompat.cadEngineStatus());
console.log('isAvailable:', cadCompat.isAvailable);
console.log('AcApDocManager present:', typeof cadCompat.AcApDocManager === 'function');
console.log('AcApDocManager.createInstance:', typeof cadCompat.AcApDocManager?.createInstance === 'function');
console.log('AcApDocManager.checkWebworkerReadiness:', typeof cadCompat.AcApDocManager?.checkWebworkerReadiness === 'function');
console.log('AcEdOpenMode present:', !!cadCompat.AcEdOpenMode);
console.log('acuiRegisterSimpleUiPlugin present:', typeof cadCompat.acuiRegisterSimpleUiPlugin === 'function');

console.log('\n--- Verifying Web-IFC Engine ---');
console.log('webIfcStatus:', webIfcCompat.webIfcStatus());
console.log('isAvailable:', webIfcCompat.isAvailable);
console.log('IfcAPI present:', typeof webIfcCompat.IfcAPI === 'function');
try {
  const ifc = new webIfcCompat.IfcAPI();
  console.log('IfcAPI instantiation: ok');
} catch (e) {
  console.error('IfcAPI instantiation failed:', e.message);
}

console.log('\n--- Verifying That Open Components Engine ---');
console.log('bimEngineStatus:', thatOpenCompat.bimEngineStatus());
console.log('isAvailable:', thatOpenCompat.isAvailable);
console.log('Components present:', typeof thatOpenCompat.Components === 'function');
console.log('Worlds present:', typeof thatOpenCompat.Worlds === 'function');
console.log('SimpleScene present:', typeof thatOpenCompat.SimpleScene === 'function');
console.log('SimpleRenderer present:', typeof thatOpenCompat.SimpleRenderer === 'function');
console.log('SimpleCamera present:', typeof thatOpenCompat.SimpleCamera === 'function');
console.log('IfcLoader present:', typeof thatOpenCompat.IfcLoader === 'function');
console.log('FragmentsManager present:', typeof thatOpenCompat.FragmentsManager === 'function');
console.log('Clipper present:', typeof thatOpenCompat.Clipper === 'function');

console.log('\n--- Verifying That Open Components Front Engine ---');
console.log('frontCapabilities:', thatOpenFrontCompat.frontCapabilities());
console.log('isAvailable:', thatOpenFrontCompat.isAvailable);
console.log('Highlighter present:', typeof thatOpenFrontCompat.Highlighter === 'function');
console.log('LengthMeasurement present:', typeof thatOpenFrontCompat.LengthMeasurement === 'function');

const allOk = cadCompat.isAvailable && webIfcCompat.isAvailable && thatOpenCompat.isAvailable && thatOpenFrontCompat.isAvailable;
console.log('\nOVERALL INTEROP STATUS:', allOk ? 'ALL ENGINES READY AND VERIFIED' : 'FAILED');
process.exit(allOk ? 0 : 1);
