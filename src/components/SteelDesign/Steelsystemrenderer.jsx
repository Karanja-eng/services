import React from 'react';
import UnifiedViewportMount from '../../bim/UnifiedViewportMount';
export function transformSteelResults(results) { return results || {}; }
export default function SteelElevationCanvas() { return <UnifiedViewportMount mode="structure" />; }
