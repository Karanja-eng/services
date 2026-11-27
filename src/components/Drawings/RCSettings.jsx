import React from 'react';
import { Eye, Tag, Settings as SettingsIcon, Sun, Code } from 'lucide-react';

/**
 * Reinforced Concrete Settings Component
 * Extracted from StructuralVisualizationComponent for reusability
 */
export function RCSettings({
    showConcrete,
    setShowConcrete,
    showRebar,
    setShowRebar,
    showGrid,
    setShowGrid,
    showAxis,
    setShowAxis,
    showDimensions,
    setShowDimensions,
    showAnnotations,
    setShowAnnotations,
    colors,
    handleColorChange,
    wireframe,
    setWireframe,
    shadows,
    setShadows,
    antialiasing,
    setAntialiasing,
    snapToGrid,
    setSnapToGrid,
    ambientIntensity,
    setAmbientIntensity,
    directionalIntensity,
    setDirectionalIntensity,
    // Frame Analysis settings
    showDeformed = false,
    setShowDeformed = () => { },
    deformationScale = 100,
    setDeformationScale = () => { },
    showDiagrams = { moment: true, shear: true, axial: false },
    setShowDiagrams = () => { },
    analysisResults = null,
    isDark = false,
    slabOpacity = 0.4,
    setSlabOpacity = () => { },
    groundOpacity = 1.0,
    setGroundOpacity = () => { },
}) {
    const textSecondary = isDark ? 'text-gray-300' : 'text-gray-600';
    const bgSection = isDark ? 'bg-gray-750' : 'bg-gray-50';

    return (
        <div className="space-y-4">
            {/* Visibility Controls */}
            <section className={`p-3 rounded ${bgSection}`}>
                <h3 className="text-sm font-semibold mb-3 flex items-center">
                    <Eye className="w-4 h-4 mr-2" />
                    Display Options
                </h3>
                <div className="space-y-2">
                    <label className="flex items-center justify-between cursor-pointer">
                        <span className="text-sm">Concrete</span>
                        <input
                            type="checkbox"
                            checked={showConcrete}
                            onChange={(e) => setShowConcrete(e.target.checked)}
                            className="w-4 h-4 rounded border-gray-600"
                        />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                        <span className="text-sm">Reinforcement</span>
                        <input
                            type="checkbox"
                            checked={showRebar}
                            onChange={(e) => setShowRebar(e.target.checked)}
                            className="w-4 h-4 rounded"
                        />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                        <span className="text-sm">Grid</span>
                        <input
                            type="checkbox"
                            checked={showGrid}
                            onChange={(e) => setShowGrid(e.target.checked)}
                            className="w-4 h-4 rounded"
                        />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                        <span className="text-sm">Axis</span>
                        <input
                            type="checkbox"
                            checked={showAxis}
                            onChange={(e) => setShowAxis(e.target.checked)}
                            className="w-4 h-4 rounded"
                        />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                        <span className="text-sm">Dimensions</span>
                        <input
                            type="checkbox"
                            checked={showDimensions}
                            onChange={(e) => setShowDimensions(e.target.checked)}
                            className="w-4 h-4 rounded"
                        />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                        <span className="text-sm">Annotations</span>
                        <input
                            type="checkbox"
                            checked={showAnnotations}
                            onChange={(e) => setShowAnnotations(e.target.checked)}
                            className="w-4 h-4 rounded"
                        />
                    </label>

                    <div className="pt-2 border-t border-gray-200 dark:border-[#1E305C]">
                        <div className="flex justify-between text-[10px] mb-1 opacity-70 uppercase tracking-tighter">
                            <span>Slab Opacity</span>
                            <span>{(slabOpacity * 100).toFixed(0)}%</span>
                        </div>
                        <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.05"
                            value={slabOpacity}
                            onChange={(e) => setSlabOpacity(Number(e.target.value))}
                            className="w-full accent-amber-500"
                        />
                    </div>

                    <div>
                        <div className="flex justify-between text-[10px] mb-1 opacity-70 uppercase tracking-tighter">
                            <span>Ground Opacity</span>
                            <span>{(groundOpacity * 100).toFixed(0)}%</span>
                        </div>
                        <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.05"
                            value={groundOpacity}
                            onChange={(e) => setGroundOpacity(Number(e.target.value))}
                            className="w-full accent-green-600"
                        />
                    </div>
                </div>
            </section>

            {/* Structural Analysis Controls */}
            {analysisResults && (
                <section className={`p-3 rounded ${bgSection} border border-amber-500/20`}>
                    <h3 className="text-sm font-semibold mb-3 flex items-center text-amber-500">
                        <Code className="w-4 h-4 mr-2" />
                        Structural Analysis
                    </h3>
                    <div className="space-y-4">
                        <label className="flex items-center justify-between cursor-pointer">
                            <span className="text-xs">Show Deflections</span>
                            <input
                                type="checkbox"
                                checked={showDeformed}
                                onChange={(e) => setShowDeformed(e.target.checked)}
                                className="w-4 h-4 rounded"
                            />
                        </label>

                        <div>
                            <div className="flex justify-between text-[10px] mb-1 opacity-70 uppercase tracking-tighter">
                                <span>Scale</span>
                                <span>{deformationScale}x</span>
                            </div>
                            <input
                                type="range"
                                min="1"
                                max="500"
                                value={deformationScale}
                                onChange={(e) => setDeformationScale(Number(e.target.value))}
                                className="w-full accent-amber-500"
                            />
                        </div>

                        <div className="pt-2 border-t border-gray-200 dark:border-[#1E305C]">
                            <p className="text-[10px] font-bold mb-2 opacity-50 uppercase">Internal Diagrams</p>
                            <div className="grid grid-cols-1 gap-2">
                                <label className="flex items-center justify-between cursor-pointer">
                                    <span className="text-xs">Moment (Mz)</span>
                                    <input
                                        type="checkbox"
                                        checked={showDiagrams.moment}
                                        onChange={(e) => setShowDiagrams({ ...showDiagrams, moment: e.target.checked })}
                                        className="w-4 h-4 rounded"
                                    />
                                </label>
                                <label className="flex items-center justify-between cursor-pointer">
                                    <span className="text-xs">Shear (Vy)</span>
                                    <input
                                        type="checkbox"
                                        checked={showDiagrams.shear}
                                        onChange={(e) => setShowDiagrams({ ...showDiagrams, shear: e.target.checked })}
                                        className="w-4 h-4 rounded"
                                    />
                                </label>
                            </div>
                        </div>
                    </div>
                </section>
            )}

            {/* Color Customization */}
            <section>
                <h3 className="text-sm font-semibold mb-3 flex items-center">
                    <Tag className="w-4 h-4 mr-2" />
                    Material Colors
                </h3>
                <div className="space-y-3">
                    {Object.entries(colors).map(([key, value]) => (
                        <div key={key} className="flex items-center justify-between">
                            <label className="text-xs capitalize">
                                {key.replace(/([A-Z])/g, ' $1').trim()}
                            </label>
                            <input
                                type="color"
                                value={value}
                                onChange={(e) => handleColorChange(key, e.target.value)}
                                className="w-10 h-8 rounded cursor-pointer border border-gray-600"
                            />
                        </div>
                    ))}
                </div>
            </section>

            {/* Rendering Options */}
            <section className={`p-3 rounded ${bgSection}`}>
                <h3 className="text-sm font-semibold mb-3 flex items-center">
                    <SettingsIcon className="w-4 h-4 mr-2" />
                    Rendering
                </h3>
                <div className="space-y-2">
                    <label className="flex items-center justify-between cursor-pointer">
                        <span className="text-sm">Wireframe</span>
                        <input
                            type="checkbox"
                            checked={wireframe}
                            onChange={(e) => setWireframe(e.target.checked)}
                            className="w-4 h-4 rounded"
                        />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                        <span className="text-sm">Shadows</span>
                        <input
                            type="checkbox"
                            checked={shadows}
                            onChange={(e) => setShadows(e.target.checked)}
                            className="w-4 h-4 rounded"
                        />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                        <span className="text-sm">Anti-aliasing</span>
                        <input
                            type="checkbox"
                            checked={antialiasing}
                            onChange={(e) => setAntialiasing(e.target.checked)}
                            className="w-4 h-4 rounded"
                        />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                        <span className="text-sm">Snap to Grid</span>
                        <input
                            type="checkbox"
                            checked={snapToGrid}
                            onChange={(e) => setSnapToGrid(e.target.checked)}
                            className="w-4 h-4 rounded"
                        />
                    </label>
                </div>
            </section>

            {/* Lighting Controls */}
            <section>
                <h3 className="text-sm font-semibold mb-3 flex items-center">
                    <Sun className="w-4 h-4 mr-2" />
                    Lighting
                </h3>
                <div className="space-y-3">
                    <div>
                        <label className="text-xs block mb-1">
                            Ambient: {ambientIntensity.toFixed(2)}
                        </label>
                        <input
                            type="range"
                            min="0"
                            max="1"
                            step="0.1"
                            value={ambientIntensity}
                            onChange={(e) => setAmbientIntensity(parseFloat(e.target.value))}
                            className="w-full"
                        />
                    </div>
                    <div>
                        <label className="text-xs block mb-1">
                            Directional: {directionalIntensity.toFixed(2)}
                        </label>
                        <input
                            type="range"
                            min="0"
                            max="2"
                            step="0.1"
                            value={directionalIntensity}
                            onChange={(e) => setDirectionalIntensity(parseFloat(e.target.value))}
                            className="w-full"
                        />
                    </div>
                </div>
            </section>

            {/* Color Legend */}
            <section className={`p-3 rounded ${isDark ? 'bg-blue-900 bg-opacity-20' : 'bg-amber-500/10'}`}>
                <h3 className="text-sm font-semibold mb-2">Color Legend</h3>
                <div className="space-y-1.5 text-xs">
                    <div className="flex items-center">
                        <div
                            className="w-4 h-4 rounded mr-2"
                            style={{ backgroundColor: colors.mainRebar }}
                        ></div>
                        <span>Main Reinforcement</span>
                    </div>
                    <div className="flex items-center">
                        <div
                            className="w-4 h-4 rounded mr-2"
                            style={{ backgroundColor: colors.stirrups }}
                        ></div>
                        <span>Stirrups/Links</span>
                    </div>
                    <div className="flex items-center">
                        <div
                            className="w-4 h-4 rounded mr-2"
                            style={{ backgroundColor: colors.distributionBars }}
                        ></div>
                        <span>Distribution Bars</span>
                    </div>
                    <div className="flex items-center">
                        <div
                            className="w-4 h-4 rounded mr-2 border"
                            style={{ backgroundColor: colors.concrete }}
                        ></div>
                        <span>Concrete</span>
                    </div>
                </div>
            </section>
        </div>
    );
}

export default RCSettings;
