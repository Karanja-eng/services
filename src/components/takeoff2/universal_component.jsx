import React, { useState, useSyncExternalStore, useMemo } from 'react';
import { FileText, List, Grid, Calculator, Box, Pencil, Check, X } from 'lucide-react';
import { displayUnit, getCoreBoq, qsStore, setCoreItemRate } from '../../qs/qsStore';

// Universal Tab Navigation
export const UniversalTabs = ({ activeTab, setActiveTab, tabs = ['calculator', 'takeoff', 'sheet', 'boq'] }) => {
    const getLabel = (tab) => {
        switch (tab) {
            case 'calculator': return 'Calculator';
            case '3d': return '3D View';
            case 'takeoff': return 'Takeoff (Editor)';
            case 'sheet': return 'Dimension Paper';
            case 'boq': return 'Bill of Quantities';
            default: return tab.charAt(0).toUpperCase() + tab.slice(1);
        }
    };

    const getIcon = (tab) => {
        switch (tab) {
            case 'calculator': return <Calculator className="w-4 h-4" />;
            case '3d': return <Box className="w-4 h-4" />;
            case 'takeoff': return <FileText className="w-4 h-4" />;
            case 'sheet': return <Grid className="w-4 h-4" />;
            case 'boq': return <List className="w-4 h-4" />;
            default: return null;
        }
    };

    return (
        <div className="flex flex-nowrap overflow-x-auto no-scrollbar border-b border-gray-200 dark:border-[#1E305C] mb-3 bg-white dark:bg-[#111C38] rounded-t-lg">
            {tabs.map(tab => (
                <button
                    key={tab}
                    onClick={() => setActiveTab(tab)}
                    className={`shrink-0 sm:flex-1 py-2.5 px-3 sm:px-4 text-xs sm:text-sm font-medium whitespace-nowrap flex items-center justify-center gap-1.5 transition-colors ${activeTab === tab
                        ? "bg-blue-600/10 text-blue-600 dark:text-blue-400 border-b-2 border-blue-600 dark:border-blue-400"
                        : "text-gray-600 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-[#162344] hover:text-gray-900 dark:hover:text-white"
                        }`}
                >
                    {getIcon(tab)}
                    {getLabel(tab)}
                </button>
            ))}
        </div>
    );
};

// Low-emphasis inline editable cell for Sheet & BOQ views
const InlineEditableCell = ({ value, displayValue, type = 'text', align = 'left', onSave }) => {
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(value ?? '');

    if (!onSave) return <span>{displayValue ?? value ?? '-'}</span>;

    if (editing) {
        return (
            <div className={`flex items-center gap-1 ${align === 'right' ? 'justify-end' : ''}`}>
                <input
                    type={type}
                    step={type === 'number' ? 'any' : undefined}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            onSave(type === 'number' ? parseFloat(draft) || 0 : draft);
                            setEditing(false);
                        } else if (e.key === 'Escape') {
                            setDraft(value ?? '');
                            setEditing(false);
                        }
                    }}
                    autoFocus
                    className="h-7 w-full min-w-[60px] max-w-[160px] rounded border border-blue-500 bg-white dark:bg-[#0D1730] px-1.5 py-0.5 text-[13px] text-gray-900 dark:text-white focus:outline-none"
                />
                <button
                    type="button"
                    onClick={() => {
                        onSave(type === 'number' ? parseFloat(draft) || 0 : draft);
                        setEditing(false);
                    }}
                    className="p-0.5 text-emerald-600 hover:text-emerald-700"
                    title="Save"
                >
                    <Check className="w-3.5 h-3.5" />
                </button>
                <button
                    type="button"
                    onClick={() => {
                        setDraft(value ?? '');
                        setEditing(false);
                    }}
                    className="p-0.5 text-gray-400 hover:text-red-500"
                    title="Cancel"
                >
                    <X className="w-3.5 h-3.5" />
                </button>
            </div>
        );
    }

    return (
        <button
            type="button"
            onClick={() => {
                setDraft(value ?? '');
                setEditing(true);
            }}
            className={`group inline-flex items-center gap-1 rounded px-1 -mx-1 py-0.5 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors text-${align} w-full ${align === 'right' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start'}`}
            title="Click to edit"
        >
            <span>{displayValue ?? value ?? '-'}</span>
            <Pencil className="w-3 h-3 opacity-0 group-hover:opacity-60 text-blue-600 dark:text-blue-400 shrink-0" />
        </button>
    );
};

// Universal Dimension Paper Sheet (with optional low-emphasis inline editing)
export const UniversalSheet = ({ items, projectInfo = {}, onUpdateItem }) => {
    if (!items || items.length === 0) {
        return (
            <div className="p-8 text-center text-gray-500 dark:text-slate-400 bg-white dark:bg-[#111C38] rounded-lg shadow border border-gray-200 dark:border-[#1E305C]">
                No items to display. Please add items in the Takeoff tab first.
            </div>
        );
    }

    return (
        <div className="bg-white dark:bg-[#111C38] dark:text-slate-100 rounded-lg shadow border border-gray-200 dark:border-[#1E305C] p-3 sm:p-6 h-full overflow-auto font-mono text-xs sm:text-sm">
            <div className="mb-4 border-b border-gray-200 dark:border-[#1E305C] pb-3">
                <h3 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white">DIMENSION PAPER</h3>
                <div className="text-xs text-gray-500 dark:text-slate-400 mt-1 grid grid-cols-2 gap-2 sm:gap-4">
                    <p><strong>Project:</strong> {projectInfo.projectName || 'N/A'}</p>
                    <p><strong>Date:</strong> {projectInfo.date || new Date().toLocaleDateString()}</p>
                    <p><strong>Location:</strong> {projectInfo.location || 'N/A'}</p>
                    <p><strong>Client:</strong> {projectInfo.clientName || 'N/A'}</p>
                </div>
            </div>

            <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] border-collapse border border-gray-300 dark:border-[#1E305C] text-[13px]">
                <thead className="sticky top-0 z-10">
                    <tr className="h-8 bg-gray-100 text-[13px] uppercase text-gray-700">
                        <th className="border border-gray-300 px-2 py-1 w-16 text-center">Timesing</th>
                        <th className="border border-gray-300 px-2 py-1 w-24 text-center">Dimension</th>
                        <th className="border border-gray-300 px-2 py-1 w-24 text-center">Squaring</th>
                        <th className="border border-gray-300 px-2 py-1 text-left">Description</th>
                        <th className="border border-gray-300 px-2 py-1 w-24 text-right">Quantity</th>
                    </tr>
                </thead>
                <tbody>
                    {items.map((item, index) => {
                        // Handle headers differently
                        if (item.isHeader) {
                            return (
                                <tr key={item.id || index} className="bg-gray-50 font-bold border-b border-gray-300">
                                    <td className="border border-gray-300 p-2 text-center text-gray-400">-</td>
                                    <td className="border border-gray-300 p-2"></td>
                                    <td className="border border-gray-300 p-2"></td>
                                    <td className="border border-gray-300 p-2 text-blue-800 uppercase underline">{item.description}</td>
                                    <td className="border border-gray-300 p-2"></td>
                                </tr>
                            );
                        }

                        // Handle regular items with dimensions
                        const hasDimensions = item.dimensions && item.dimensions.length > 0;

                        if (!hasDimensions) {
                            // If item has no dimensions but has a quantity (direct entry)
                            return (
                                <tr key={item.id || index} className="border-b border-gray-300 hover:bg-gray-50">
                                    <td className="border border-gray-300 p-2"></td>
                                    <td className="border border-gray-300 p-2"></td>
                                    <td className="border border-gray-300 p-2"></td>
                                    <td className="border border-gray-300 dark:border-[#1E305C] p-2">
                                        <span className="font-semibold text-gray-900 dark:text-white">
                                            <InlineEditableCell
                                                value={item.description}
                                                onSave={onUpdateItem ? (val) => onUpdateItem(item.id, { description: val }) : undefined}
                                            />
                                        </span>
                                    </td>
                                    <td className="border border-gray-300 dark:border-[#1E305C] p-2 text-right font-bold">
                                        <InlineEditableCell
                                            value={item.quantity}
                                            displayValue={`${item.quantity ? parseFloat(item.quantity).toFixed(2) : ''} ${item.unit || ''}`}
                                            type="number"
                                            align="right"
                                            onSave={onUpdateItem ? (val) => onUpdateItem(item.id, { quantity: val }) : undefined}
                                        />
                                    </td>
                                </tr>
                            );
                        }

                        return (
                            <React.Fragment key={item.id || index}>
                                {item.dimensions.map((dim, dimIndex) => {
                                    const isLastDim = dimIndex === item.dimensions.length - 1;

                                    // Calculate squaring for this row
                                    const num = parseFloat(dim.number) || 1;
                                    const len = parseFloat(dim.length) || 0;
                                    const wid = parseFloat(dim.width) || 1;
                                    const hgt = parseFloat(dim.height) || 1;
                                    // Only squared if length is provided
                                    const squared = dim.length ? (num * len * (dim.width ? wid : 1) * (dim.height ? hgt : 1)) : null;

                                    return (
                                        <tr key={`${item.id}-dim-${dimIndex}`} className="border-b border-gray-300 hover:bg-gray-50">
                                            <td className="border-r border-gray-300 p-2 text-center align-top text-gray-600">
                                                {dim.number > 1 ? dim.number : ''}
                                                {dim.deduction ? <span className="text-red-500 text-xs block">(Ded)</span> : ''}
                                            </td>
                                            <td className="border-r border-gray-300 p-2 text-center align-top">
                                                {dim.length && (
                                                    <div className="flex flex-col items-center leading-tight">
                                                        <span>{parseFloat(dim.length).toFixed(2)}</span>
                                                        {dim.width && <span>{parseFloat(dim.width).toFixed(2)}</span>}
                                                        {dim.height && <span>{parseFloat(dim.height).toFixed(2)}</span>}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="border-r border-gray-300 dark:border-[#1E305C] p-2 text-center align-top font-medium text-blue-600 dark:text-blue-400">
                                                {squared !== null ? squared.toFixed(2) : ''}
                                            </td>
                                            <td className="border-r border-gray-300 dark:border-[#1E305C] p-2 align-top relative">
                                                {dimIndex === 0 && (
                                                    <div className="font-medium text-gray-800 dark:text-slate-100">
                                                        <InlineEditableCell
                                                            value={item.description}
                                                            onSave={onUpdateItem ? (val) => onUpdateItem(item.id, { description: val }) : undefined}
                                                        />
                                                    </div>
                                                )}
                                            </td>
                                            <td className="border-r border-gray-300 dark:border-[#1E305C] p-2 text-right align-bottom font-bold text-gray-900 dark:text-white bg-gray-50 dark:bg-[#0B132B]">
                                                {isLastDim && item.quantity ? (
                                                    <InlineEditableCell
                                                        value={item.quantity}
                                                        displayValue={`${parseFloat(item.quantity).toFixed(2)} ${item.unit || ''}`}
                                                        type="number"
                                                        align="right"
                                                        onSave={onUpdateItem ? (val) => onUpdateItem(item.id, { quantity: val }) : undefined}
                                                    />
                                                ) : ''}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </React.Fragment>
                        );
                    })}
                </tbody>
            </table>
            </div>
        </div>
    );
};

// Universal BOQ (with optional low-emphasis inline editing)
export const UniversalBOQ = ({ items, projectInfo = {}, onUpdateItem }) => {
    const coreVersion = useSyncExternalStore(qsStore.subscribe, qsStore.getVersion);

    const coreRows = useMemo(() => {
        if (qsStore.getState().lines.length === 0) return null;
        try {
            const boq = getCoreBoq();
            const rows = [];
            for (const bill of boq.bills) {
                for (const sec of bill.sections) {
                    rows.push({
                        id: `core-hdr-${bill.bill}-${sec.section}`,
                        billNo: bill.bill,
                        description: sec.section,
                        isHeader: true,
                    });
                    for (const it of sec.items) {
                        rows.push({
                            id: it.key,
                            coreKey: it.key,
                            billNo: it.bill,
                            itemNo: it.letter,
                            description: it.text,
                            unit: displayUnit(it.unit),
                            quantity: it.quantity,
                            rate: it.rateCents === null ? 0 : it.rateCents / 100,
                            amount: it.amountCents === null ? 0 : it.amountCents / 100,
                            isHeader: false,
                        });
                    }
                }
            }
            return rows;
        } catch {
            return null;
        }
    }, [coreVersion]);

    const sourceItems = coreRows && coreRows.length > 0 ? coreRows : items;

    if (!sourceItems || sourceItems.length === 0) {
        return (
            <div className="p-8 text-center text-gray-500 dark:text-slate-400 bg-white dark:bg-[#111C38] rounded-lg shadow border border-gray-200 dark:border-[#1E305C]">
                No items to display. Please add items in the Takeoff tab first.
            </div>
        );
    }

    // Filter out empty items or invalid ones, but keep headers and items with descriptions
    const validItems = sourceItems.filter(item => item.isHeader || (item.description && (item.quantity !== undefined || item.amount !== undefined)));

    const totalAmount = validItems.reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);

    // Group items by class/header so each subtotal closes its own class
    const groupedSections = [];
    let currentSection = null;
    for (const item of validItems) {
        if (item.isHeader) {
            if (currentSection) groupedSections.push(currentSection);
            currentSection = { header: item, items: [], subtotal: 0 };
        } else {
            if (!currentSection) {
                currentSection = { header: null, items: [], subtotal: 0 };
            }
            currentSection.items.push(item);
            currentSection.subtotal += parseFloat(item.amount) || 0;
        }
    }
    if (currentSection) groupedSections.push(currentSection);

    return (
        <div className="bg-white dark:bg-[#111C38] dark:text-slate-100 rounded-lg shadow border border-gray-200 dark:border-[#1E305C] p-3 h-full overflow-auto text-[13px]">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-gray-300 dark:border-[#1E305C] pb-2">
                <h3 className="text-sm font-bold text-gray-900 dark:text-white">BILL OF QUANTITIES</h3>
                <div className="text-[13px] text-gray-700 dark:text-slate-300 flex flex-wrap gap-4">
                    <span><strong>Project:</strong> {projectInfo.projectName || 'N/A'}</span>
                    <span><strong>Client:</strong> {projectInfo.clientName || 'N/A'}</span>
                    <span><strong>Date:</strong> {projectInfo.date || new Date().toLocaleDateString()}</span>
                    <span><strong>Currency:</strong> {projectInfo.currency || 'KES'}</span>
                </div>
            </div>

            <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-[13px] border-collapse">
                <thead className="sticky top-0 z-10">
                    <tr className="h-8 bg-gray-800 text-white text-[13px]">
                        <th className="px-2 py-1 text-left w-16 border border-gray-700">Item</th>
                        <th className="px-2 py-1 text-left border border-gray-700">Description</th>
                        <th className="px-2 py-1 text-center w-20 border border-gray-700">Unit</th>
                        <th className="px-2 py-1 text-right w-24 border border-gray-700">Quantity</th>
                        <th className="px-2 py-1 text-right w-28 border border-gray-700">Rate</th>
                        <th className="px-2 py-1 text-right w-32 border border-gray-700">Amount</th>
                    </tr>
                </thead>
                <tbody>
                    {groupedSections.map((sec, sIdx) => (
                        <React.Fragment key={sec.header?.id || `sec-${sIdx}`}>
                            {sec.header && (
                                <tr className="h-8 bg-gray-100 font-bold text-black text-[13px]">
                                    <td className="px-2 py-1 border border-gray-300">{sec.header.billNo}</td>
                                    <td className="px-2 py-1 border border-gray-300 uppercase" colSpan={5}>{sec.header.description}</td>
                                </tr>
                            )}
                            {sec.items.map((item, index) => (
                                <tr key={item.id || index} className="h-8 border-b border-gray-200 dark:border-[#1E305C] hover:bg-gray-50 dark:hover:bg-[#162344] text-gray-900 dark:text-slate-100">
                                    <td className="px-2 py-1 border border-gray-300 dark:border-[#1E305C]">{item.itemNo || item.billNo}</td>
                                    <td className="px-2 py-1 border border-gray-300 dark:border-[#1E305C] font-medium">
                                        <InlineEditableCell
                                            value={item.description}
                                            onSave={onUpdateItem ? (val) => onUpdateItem(item.id, { description: val }) : undefined}
                                        />
                                    </td>
                                    <td className="px-2 py-1 border border-gray-300 dark:border-[#1E305C] text-center">
                                        <InlineEditableCell
                                            value={item.unit}
                                            align="center"
                                            onSave={onUpdateItem ? (val) => onUpdateItem(item.id, { unit: val }) : undefined}
                                        />
                                    </td>
                                    <td className="px-2 py-1 border border-gray-300 dark:border-[#1E305C] text-right font-mono font-bold">
                                        <InlineEditableCell
                                            value={item.quantity}
                                            displayValue={item.quantity ? parseFloat(item.quantity).toFixed(2) : '-'}
                                            type="number"
                                            align="right"
                                            onSave={onUpdateItem ? (val) => onUpdateItem(item.id, { quantity: val }) : undefined}
                                        />
                                    </td>
                                    <td className="px-2 py-1 border border-gray-300 dark:border-[#1E305C] text-right font-mono">
                                        <InlineEditableCell
                                            value={item.rate}
                                            displayValue={item.rate ? parseFloat(item.rate).toLocaleString(undefined, { minimumFractionDigits: 2 }) : '-'}
                                            type="number"
                                            align="right"
                                            onSave={(val) => {
                                                if (item.coreKey) {
                                                    setCoreItemRate(item.coreKey, val === '' ? null : Number(val));
                                                }
                                                if (onUpdateItem) {
                                                    onUpdateItem(item.id, { rate: val });
                                                }
                                            }}
                                        />
                                    </td>
                                    <td className="px-2 py-1 border border-gray-300 dark:border-[#1E305C] text-right font-bold font-mono text-blue-700 dark:text-blue-400">
                                        {item.amount ? parseFloat(item.amount).toLocaleString(undefined, { minimumFractionDigits: 2 }) : '-'}
                                    </td>
                                </tr>
                            ))}
                            {sec.header && (
                                <tr className="h-8 bg-amber-50 font-bold text-gray-900 text-[13px]">
                                    <td colSpan={5} className="px-2 py-1 text-right border border-gray-300">
                                        Sub-total {sec.header.billNo || sec.header.description}:
                                    </td>
                                    <td className="px-2 py-1 text-right font-mono border border-gray-300">
                                        {sec.subtotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                    </td>
                                </tr>
                            )}
                        </React.Fragment>
                    ))}

                    {/* Total Row */}
                    <tr className="h-8 bg-gray-200 font-bold text-[13px]">
                        <td colSpan={5} className="px-2 py-1 text-right border border-gray-300">TOTAL AMOUNT</td>
                        <td className="px-2 py-1 text-right border border-gray-300 text-blue-800 font-mono">
                            {totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                    </tr>
                </tbody>
            </table>
            </div>

            <div className="mt-6 p-3 sm:p-4 bg-gray-50 dark:bg-[#0B132B] border border-gray-200 dark:border-[#1E305C] rounded text-xs sm:text-sm text-gray-600 dark:text-slate-400">
                <p className="font-semibold mb-2">Notes:</p>
                <ul className="list-disc pl-5 space-y-1">
                    <li>Rates are inclusive of overheads and profit unless otherwise stated.</li>
                    <li>Quantities are net in place.</li>
                </ul>
            </div>
        </div>
    );
};

export default { UniversalTabs, UniversalSheet, UniversalBOQ };
