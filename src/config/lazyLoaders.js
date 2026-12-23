/**
 * Fundi Studio — Dynamic & Lazy Loader Registry
 *
 * Heavy engineering and rendering engines (Three.js R3F, MLightCAD, ThatOpen Components,
 * web-ifc, OpenCascade WASM, TensorFlow) are loaded strictly ON-DEMAND when their
 * specific workspace route or artifact is opened by the user.
 *
 * This prevents V8 heap exhaustion on initial startup and guarantees that
 * lightweight calculation and BOQ tools load instantaneously with minimal RAM.
 */

// On-demand CAD & BIM Workbench loaders (unified single shell)
export const loadInteropWorkbench = () => import('../components/bim_studio/FundiStudioShell');
export const loadCadDrawer = () => import('../components/bim_studio/FundiStudioShell');
export const loadStructuralVisualizer = () => import('../components/bim_studio/FundiStudioShell');

// Heavy WASM & ML loaders (isolated from the main bundle)
export const loadOpenCascade = () => import('opencascade.js');
export const loadTensorFlow = () => import('@tensorflow/tfjs');
export const loadWebIfc = () => import('web-ifc');
export const loadThatOpenComponents = () => import('@thatopen/components');
