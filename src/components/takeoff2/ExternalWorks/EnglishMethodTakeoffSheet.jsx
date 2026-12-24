import React, { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { Download, Printer, Plus, Trash2, Edit2, Copy, Eye, X, ChevronDown, ChevronUp, Grid, List, FileText } from "lucide-react";
import { UniversalSheet, UniversalBOQ } from "../universal_component";
import { searchQsDescriptions } from "../../../qs/qsLibraryBrowser";
import { coreToSheetItems, qsStore, syncSheetItemsToCore } from "../../../qs/qsStore";

const EditableDescription = ({ value, onChange, placeholder }) => {
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [filteredSuggestions, setFilteredSuggestions] = useState([]);
  const wrapperRef = useRef(null);

  useEffect(() => {
    const q = (value || "").trim();
    if (!q || !showSuggestions) {
      setFilteredSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      searchQsDescriptions(q, { limit: 10 })
        .then((items) => {
          if (!cancelled) {
            setFilteredSuggestions(items.map((it) => it.description));
          }
        })
        .catch(() => {
          if (!cancelled) setFilteredSuggestions([]);
        });
    }, 80);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [value, showSuggestions]);

  const handleSelect = (desc) => {
    onChange(desc);
    setShowSuggestions(false);
  };

  const handleChange = (e) => {
    onChange(e.target.value);
    setShowSuggestions(true);
  };

  // Click outside to close
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <div
      ref={wrapperRef}
      style={{ position: "relative", width: "100%" }}
      className="no-print"
    >
      <input
        type="text"
        value={value || ""}
        onChange={handleChange}
        onFocus={() => setShowSuggestions(true)}
        placeholder={placeholder}
        style={{
          width: "100%",
          padding: "8px",
          border: "1px solid #ccc",
          borderRadius: "4px",
          fontSize: "13px",
          fontFamily: "Arial, sans-serif",
          color: "#000",
        }}
      />
      {showSuggestions && filteredSuggestions.length > 0 && (
        <ul
          style={{
            position: "absolute",
            top: "100%",
            left: 0,
            right: 0,
            backgroundColor: "white",
            border: "1px solid #ddd",
            borderRadius: "0 0 4px 4px",
            boxShadow: "0 4px 6px rgba(0,0,0,0.1)",
            maxHeight: "200px",
            overflowY: "auto",
            zIndex: 1000,
            listStyle: "none",
            padding: 0,
            margin: 0,
          }}
        >
          {filteredSuggestions.map((desc, idx) => (
            <li
              key={idx}
              onClick={() => handleSelect(desc)}
              style={{
                padding: "8px 12px",
                cursor: "pointer",
                borderBottom: "1px solid #f0f0f0",
                fontSize: "12px",
                transition: "background 0.1s",
              }}
              onMouseEnter={(e) => (e.target.style.background = "#f5f5f5")}
              onMouseLeave={(e) => (e.target.style.background = "white")}
            >
              {desc}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

// Default sample items if none provided
const DEFAULT_ITEMS = [
  {
    id: 1,
    billNo: "A",
    itemNo: "1",
    description: "DEMOLITION & SITE CLEARANCE (Class D)",
    dimensions: [],
    quantity: null,
    unit: "",
    rate: null,
    amount: null,
    isHeader: true,
  },
  {
    id: 2,
    billNo: "A",
    itemNo: "1.1",
    description: "Site clearance, general",
    dimensions: [
      {
        id: 1,
        length: "50.00",
        width: "40.00",
        height: "",
        number: "1",
        deduction: false,
      },
      {
        id: 2,
        length: "12.00",
        width: "10.00",
        height: "",
        number: "1",
        deduction: true,
      },
    ],
    quantity: 1880.0,
    unit: "m²",
    rate: 150.0,
    amount: 282000.0,
    isHeader: false,
  },
  {
    id: 3,
    billNo: "A",
    itemNo: "1.2",
    description: "Remove trees, girth 0.5-2m",
    dimensions: [
      {
        id: 1,
        length: "",
        width: "",
        height: "",
        number: "3",
        deduction: false,
      },
    ],
    quantity: 3,
    unit: "no",
    rate: 5000.0,
    amount: 15000.0,
    isHeader: false,
  },
  {
    id: 4,
    billNo: "A",
    itemNo: "1.3",
    description: "Remove trees, girth >2m",
    dimensions: [
      {
        id: 1,
        length: "",
        width: "",
        height: "",
        number: "2",
        deduction: false,
      },
    ],
    quantity: 2,
    unit: "no",
    rate: 8000.0,
    amount: 16000.0,
    isHeader: false,
  },
  {
    id: 5,
    billNo: "B",
    itemNo: "2",
    description: "EARTHWORKS (Class E)",
    dimensions: [],
    quantity: null,
    unit: "",
    rate: null,
    amount: null,
    isHeader: true,
  },
  {
    id: 6,
    billNo: "B",
    itemNo: "2.1",
    description: "Excavate vegetable soil for preservation, average depth 150mm",
    dimensions: [
      {
        id: 1,
        length: "50.00",
        width: "40.00",
        height: "0.15",
        number: "1",
        deduction: false,
      },
    ],
    quantity: 300.0,
    unit: "m³",
    rate: 250.0,
    amount: 75000.0,
    isHeader: false,
  },
];

export default function EnglishMethodTakeoffSheet({
  initialItems = DEFAULT_ITEMS,
  onChange,
  planImageUrl,
  buildingData,
  hideInternalTabs = false,
}) {
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [editorSubTab, setEditorSubTab] = useState("editor"); // "editor" | "sheet" | "boq"
  const [infoExpanded, setInfoExpanded] = useState(false);
  const [editingInfo, setEditingInfo] = useState(false);
  const [viewMode, setViewMode] = useState("table"); // "auto" (cards on mobile, table on desktop), "cards", "table"
  const [expandedCards, setExpandedCards] = useState({});

  const handleInlineItemUpdate = useCallback((itemId, patch) => {
    setTakeoffItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it;
        const next = { ...it, ...patch };
        if ("quantity" in patch || "rate" in patch) {
          const q = parseFloat(next.quantity) || 0;
          const r = parseFloat(next.rate) || 0;
          next.amount = q * r;
        }
        return next;
      })
    );
  }, []);

  const toggleCardExpanded = (id) => {
    setExpandedCards((prev) => ({ ...prev, [id]: !prev[id] }));
  };
  const [projectInfo, setProjectInfo] = useState(() => {
    const defaults = {
      projectName: "PROPOSED EXTERNAL WORKS",
      location: "Sample Site",
      drawingNo: "DRG No.01",
      date: new Date().toISOString().split("T")[0],
      takenBy: "",
      checkedBy: "",
      scale: "1:100",
    };
    try {
      const saved = localStorage.getItem("fundi_boq_company_info_v1");
      return saved ? { ...defaults, ...JSON.parse(saved) } : defaults;
    } catch {
      return defaults;
    }
  });
  const [infoDraft, setInfoDraft] = useState(projectInfo);

  const saveProjectInfo = () => {
    setProjectInfo(infoDraft);
    try {
      localStorage.setItem("fundi_boq_company_info_v1", JSON.stringify(infoDraft));
    } catch {
      /* ignore storage errors */
    }
    setEditingInfo(false);
  };

  const syncingToCoreRef = useRef(false);
  const [takeoffItems, setTakeoffItems] = useState(() => {
    const coreItems = coreToSheetItems(qsStore.getState());
    if (coreItems.length > 0) return coreItems;
    return initialItems;
  });

  // Use a ref to keep the latest onChange callback without triggering the effect loop
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  // Notify parent and sync user edits into qsStore
  useEffect(() => {
    if (onChangeRef.current) {
      onChangeRef.current(takeoffItems);
    }
    syncingToCoreRef.current = true;
    try {
      syncSheetItemsToCore(takeoffItems);
    } finally {
      syncingToCoreRef.current = false;
    }
  }, [takeoffItems]);

  // Reflect external qsStore updates (e.g. approved agent proposal, undo, .fundi load)
  useEffect(() => {
    return qsStore.subscribe(() => {
      if (syncingToCoreRef.current) return;
      const next = coreToSheetItems(qsStore.getState());
      if (next.length > 0) {
        setTakeoffItems(next);
      }
    });
  }, []);



  const calculateDimensionTotal = (dimensions) => {
    if (!dimensions || dimensions.length === 0) return 0;

    return dimensions.reduce((total, dim) => {
      const num = parseFloat(dim.number) || 1;
      const len = parseFloat(dim.length) || 1;
      const wid = parseFloat(dim.width) || 1;
      const hgt = parseFloat(dim.height) || 1;

      let dimTotal = num * len;
      if (dim.width) dimTotal *= wid;
      if (dim.height) dimTotal *= hgt;

      return dim.deduction ? total - dimTotal : total + dimTotal;
    }, 0);
  };

  const addNewClass = useCallback(() => {
    setTakeoffItems((prevItems) => {
      const lastItem = prevItems[prevItems.length - 1];
      const nextBillNo = lastItem
        ? String.fromCharCode(lastItem.billNo.charCodeAt(0) + 1)
        : "A";

      const newHeader = {
        id: Date.now(),
        billNo: nextBillNo,
        itemNo: "",
        description: "NEW WORK CLASS",
        dimensions: [],
        quantity: null,
        unit: "",
        rate: null,
        amount: null,
        isHeader: true,
      };

      const newItem = {
        id: Date.now() + 1,
        billNo: nextBillNo,
        itemNo: "1",
        description: "Description of work...",
        dimensions: [
          {
            id: 1,
            length: "",
            width: "",
            height: "",
            number: "1",
            deduction: false,
          },
        ],
        quantity: 0,
        unit: "m²",
        rate: 0,
        amount: 0,
        isHeader: false,
      };
      return [...prevItems, newHeader, newItem];
    });
  }, []);

  const updateItemNo = useCallback((id, newNo) => {
    setTakeoffItems((items) =>
      items.map((item) => (item.id === id ? { ...item, itemNo: newNo } : item))
    );
  }, []);

  const addNewItem = useCallback(() => {
    setTakeoffItems((prevItems) => [
      ...prevItems,
      {
        id: Date.now(),
        billNo: "A",
        itemNo: "",
        description: "New item",
        dimensions: [
          {
            id: 1,
            length: "",
            width: "",
            height: "",
            number: "1",
            deduction: false,
          },
        ],
        quantity: 0,
        unit: "m²",
        rate: 0,
        amount: 0,
        isHeader: false,
      },
    ]);
  }, []);

  const addItemBelow = useCallback((index) => {
    setTakeoffItems((prevItems) => {
      const newItem = {
        id: Date.now(),
        billNo: prevItems[index].billNo,
        itemNo: "",
        description: "",
        dimensions: [
          {
            id: 1,
            length: "",
            width: "",
            height: "",
            number: "1",
            deduction: false,
          },
        ],
        quantity: 0,
        unit: "m²",
        rate: 0,
        amount: 0,
        isHeader: false,
      };
      const newItems = [...prevItems];
      newItems.splice(index + 1, 0, newItem);
      return newItems;
    });
  }, []);

  const deleteItem = useCallback((id) => {
    setTakeoffItems((prevItems) => prevItems.filter((item) => item.id !== id));
  }, []);

  const updateItemDescription = useCallback((id, newDesc) => {
    setTakeoffItems((prevItems) =>
      prevItems.map((item) =>
        item.id === id ? { ...item, description: newDesc } : item
      )
    );
  }, []);

  const updateRate = useCallback((itemId, newRate) => {
    setTakeoffItems((prevItems) =>
      prevItems.map((item) => {
        if (item.id === itemId) {
          const rate = parseFloat(newRate) || 0;
          const amount = item.quantity ? item.quantity * rate : 0;
          return { ...item, rate: rate, amount: amount };
        }
        return item;
      })
    );
  }, []);

  const updateDimension = useCallback((itemId, dimId, field, value) => {
    setTakeoffItems((prevItems) =>
      prevItems.map((item) => {
        if (item.id === itemId) {
          const updatedDimensions = item.dimensions.map((dim) =>
            dim.id === dimId ? { ...dim, [field]: value } : dim
          );
          const newQuantity = calculateDimensionTotal(updatedDimensions);
          const newAmount = item.rate ? newQuantity * item.rate : 0;
          return {
            ...item,
            dimensions: updatedDimensions,
            quantity: newQuantity,
            amount: newAmount,
          };
        }
        return item;
      })
    );
  }, []);

  const addDimension = useCallback((itemId) => {
    setTakeoffItems((prevItems) =>
      prevItems.map((item) => {
        if (item.id === itemId) {
          return {
            ...item,
            dimensions: [
              ...item.dimensions,
              {
                id: Date.now(),
                length: "",
                width: "",
                height: "",
                number: "1",
                deduction: false,
              },
            ],
          };
        }
        return item;
      })
    );
  }, []);

  const deleteDimension = useCallback((itemId, dimId) => {
    setTakeoffItems((prevItems) =>
      prevItems.map((item) => {
        if (item.id === itemId) {
          const updatedDimensions = item.dimensions.filter((d) => d.id !== dimId);
          const newQuantity = calculateDimensionTotal(updatedDimensions);
          const newAmount = item.rate ? newQuantity * item.rate : 0;
          return {
            ...item,
            dimensions: updatedDimensions,
            quantity: newQuantity,
            amount: newAmount,
          };
        }
        return item;
      })
    );
  }, []);

  const duplicateItem = useCallback((itemId) => {
    setTakeoffItems((prevItems) => {
      const itemIndex = prevItems.findIndex((it) => it.id === itemId);
      if (itemIndex === -1) return prevItems;
      const original = prevItems[itemIndex];
      const copy = {
        ...original,
        id: Date.now(),
        itemNo: `${original.itemNo || ""}-copy`,
        dimensions: (original.dimensions || []).map((d) => ({
          ...d,
          id: Date.now() + Math.floor(Math.random() * 1000),
        })),
      };
      const next = [...prevItems];
      next.splice(itemIndex + 1, 0, copy);
      return next;
    });
  }, []);

  const updateItemRate = updateRate;

  const handlePrint = () => {
    window.print();
  };

  const exportToPDF = () => {
    alert("PDF export functionality would be implemented here");
  };

  const exportToXML = () => {
    const xmlData = generateXML(takeoffItems, projectInfo);
    const blob = new Blob([xmlData], { type: "application/xml" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `takeoff-${projectInfo.drawingNo}.xml`;
    link.click();
  };

  const generateXML = (items, info) => {
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
    xml += "<TakeoffSheet>\n";
    xml += `  <ProjectInfo>\n`;
    xml += `    <ProjectName>${info.projectName}</ProjectName>\n`;
    xml += `    <Location>${info.location}</Location>\n`;
    xml += `    <DrawingNo>${info.drawingNo}</DrawingNo>\n`;
    xml += `    <Date>${info.date}</Date>\n`;
    xml += `  </ProjectInfo>\n`;
    xml += `  <Items>\n`;

    items.forEach((item) => {
      xml += `    <Item>\n`;
      xml += `      <BillNo>${item.billNo}</BillNo>\n`;
      xml += `      <ItemNo>${item.itemNo}</ItemNo>\n`;
      xml += `      <Description>${item.description}</Description>\n`;
      xml += `      <Quantity>${item.quantity || 0}</Quantity>\n`;
      xml += `      <Unit>${item.unit}</Unit>\n`;
      xml += `      <Rate>${item.rate || 0}</Rate>\n`;
      xml += `      <Amount>${item.amount || 0}</Amount>\n`;
      xml += `    </Item>\n`;
    });

    xml += `  </Items>\n`;
    xml += "</TakeoffSheet>";
    return xml;
  };

  const calculateSubtotal = (billNo) => {
    return takeoffItems
      .filter((item) => item.billNo === billNo && !item.isHeader && item.amount)
      .reduce((sum, item) => sum + (item.amount || 0), 0);
  };

  const calculateGrandTotal = () => {
    return takeoffItems
      .filter((item) => !item.isHeader && item.amount)
      .reduce((sum, item) => sum + (item.amount || 0), 0);
  };

  const [activeSegment, setActiveSegment] = useState("all");
  const API_BASE = `http://${window.location.hostname}:8001`;

  return (
    <div
      style={{
        fontFamily: "Arial, sans-serif",
        padding: "20px",
        maxWidth: "1400px",
        margin: "0 auto",
        overflow: "auto",
        maxHeight: "85vh",
        border: "1px solid #eee",
        borderRadius: "8px",
        background: "white",
        boxShadow: "0 2px 10px rgba(0,0,0,0.05)",
        color: "#000"
      }}
    >
      <style>{`
        @media print {
          .no-print { display: none !important; }
          table { page-break-inside: auto; }
          tr { page-break-inside: avoid; page-break-after: auto; }
          input { border: none !important; padding: 0 !important; }
          button { display: none !important; }
        }
        .takeoff-table {
          width: 100%;
          border-collapse: collapse;
          margin-top: 8px;
          font-size: 13px;
        }
        .takeoff-table tr {
          height: 32px;
        }
        .takeoff-table th,
        .takeoff-table td {
          border: 1px solid #cbd5e1;
          padding: 2px 6px;
          height: 32px;
          font-size: 13px;
          text-align: left;
          color: #000;
        }
        .takeoff-table th {
          background: #f1f5f9;
          font-weight: bold;
          text-align: center;
          color: #000;
          position: sticky;
          top: 0;
          z-index: 10;
        }
        .dim-cell {
          text-align: right;
          font-family: 'Courier New', monospace;
          color: #000;
        }
        .header-row {
          background: #e8f4f8;
          font-weight: bold;
          color: #000;
        }
        .header-row td {
          font-size: 13px;
          padding: 2px 6px;
          height: 32px;
        }
        .dimension-row {
          background: #fafafa;
        }
        .subtotal-row {
          background: #fffacd;
          font-weight: bold;
          height: 32px;
        }
        input[type="text"],
        input[type="number"] {
          border: 1px solid #ddd;
          height: 28px;
          padding: 2px 6px;
          font-size: 13px;
          width: 100%;
          box-sizing: border-box;
          font-family: inherit;
          color: #000;
        }
        input:focus {
          outline: 2px solid #2196F3;
          border-color: transparent;
        }
        .action-btn {
          background: none;
          border: none;
          cursor: pointer;
          padding: 4px;
          margin: 0 2px;
          border-radius: 4px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }
        .action-btn:hover {
          background-color: #f0f0f0;
        }
      `}</style>

      {/* Header & Compact Action Toolbar */}
      <div className="no-print mb-3 space-y-2">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <h1 className="m-0 text-base sm:text-xl font-bold text-gray-900 dark:text-white">Quantity Takeoff</h1>
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <button
              type="button"
              onClick={addNewClass}
              className="shrink-0 inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-colors"
            >
              <Plus size={14} /> Add Class
            </button>
            <button
              type="button"
              onClick={addNewItem}
              className="shrink-0 inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors"
            >
              <Plus size={14} /> Add Item
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="shrink-0 inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-gray-100 hover:bg-gray-200 dark:bg-[#162344] dark:hover:bg-[#1E305C] text-gray-800 dark:text-slate-100 border border-gray-200 dark:border-[#1E305C] text-xs font-medium transition-colors"
            >
              <Printer size={14} /> Print
            </button>
            <button
              type="button"
              onClick={exportToPDF}
              className="shrink-0 inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-gray-100 hover:bg-gray-200 dark:bg-[#162344] dark:hover:bg-[#1E305C] text-gray-800 dark:text-slate-100 border border-gray-200 dark:border-[#1E305C] text-xs font-medium transition-colors"
            >
              <Download size={14} /> PDF
            </button>
            <button
              type="button"
              onClick={exportToXML}
              className="shrink-0 inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-gray-100 hover:bg-gray-200 dark:bg-[#162344] dark:hover:bg-[#1E305C] text-gray-800 dark:text-slate-100 border border-gray-200 dark:border-[#1E305C] text-xs font-medium transition-colors"
            >
              <Download size={14} /> XML
            </button>
            {planImageUrl && (
              <button
                type="button"
                onClick={() => setShowPlanModal(true)}
                className="shrink-0 inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-xs font-semibold transition-colors"
              >
                <Eye size={14} /> View Plan
              </button>
            )}
          </div>
        </div>

        {/* Embedded Takeoff / Sheet / BOQ Switcher */}
        {!hideInternalTabs && (
        <div className="inline-flex rounded-xl bg-gray-100 dark:bg-[#111C38] p-1 border border-gray-200 dark:border-[#1E305C]">
          {[
            { id: "editor", label: "Takeoff", Icon: Edit2 },
            { id: "sheet", label: "Sheet", Icon: Grid },
            { id: "boq", label: "BOQ", Icon: FileText },
          ].map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setEditorSubTab(id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-[13px] font-semibold transition-colors ${
                editorSubTab === id
                  ? "bg-blue-600 text-white shadow-sm"
                  : "text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white"
              }`}
            >
              <Icon size={13} />
              <span>{label}</span>
            </button>
          ))}
        </div>
        )}
      </div>

      {/* Plan Image Modal */}
      {showPlanModal && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 1000,
            backgroundColor: "rgba(0,0,0,0.85)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "20px"
          }}
        >
          <div
            style={{
              backgroundColor: "white",
              borderRadius: "16px",
              width: "100%",
              maxWidth: "1100px",
              maxHeight: "95vh",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "20px",
                borderBottom: "1px solid #eee"
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: "1.25rem", fontWeight: "900" }}>Detection Verification</h3>
                <p style={{ margin: "4px 0 0 0", fontSize: "0.875rem", color: "#666" }}>
                  Toggle layers to verify AI detections on the floor plan
                </p>
              </div>
              <button
                onClick={() => setShowPlanModal(false)}
                style={{
                  background: "#f5f5f5",
                  border: "none",
                  cursor: "pointer",
                  padding: "10px",
                  borderRadius: "12px",
                }}
              >
                <X size={24} color="#000" />
              </button>
            </div>

            {/* Layer Controls */}
            <div style={{ padding: "12px 20px", background: "#fcfcfc", borderBottom: "1px solid #eee", display: "flex", gap: "8px", overflowX: "auto" }}>
              {['all', 'rooms', 'walls', 'beams', 'slabs', 'columns', 'stairs', 'contours'].map(seg => (
                <button
                  key={seg}
                  onClick={() => setActiveSegment(seg)}
                  style={{
                    padding: "6px 16px",
                    borderRadius: "8px",
                    fontSize: "11px",
                    fontWeight: "900",
                    textTransform: "uppercase",
                    border: activeSegment === seg ? "2px solid #000" : "1px solid #ddd",
                    backgroundColor: activeSegment === seg ? "#000" : "#fff",
                    color: activeSegment === seg ? "#fff" : "#666",
                    cursor: "pointer",
                    transition: "all 0.2s"
                  }}
                >
                  {seg}
                </button>
              ))}
            </div>

            <div
              style={{
                flex: 1,
                overflow: "auto",
                backgroundColor: "#f0f0f0",
                position: "relative",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "20px"
              }}
            >
              <img
                src={planImageUrl}
                alt="Floor Plan"
                style={{
                  maxWidth: "100%",
                  height: "auto",
                  opacity: activeSegment === 'all' ? 1 : 0,
                  filter: activeSegment === 'all' ? "none" : "grayscale(100%)",
                  transition: "all 0.3s"
                }}
              />
              {activeSegment !== 'all' && (
                <img
                  src={`${API_BASE}/opencv/${activeSegment}?file_id=${buildingData?.project_id}`}
                  style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", objectFit: "contain", mixBlendMode: "multiply" }}
                  alt="Layer Overlay"
                  onError={(e) => e.target.style.display = 'none'}
                />
              )}
            </div>
            <div style={{ padding: "16px", backgroundColor: "#fff", borderTop: "1px solid #eee", display: "flex", justifyContent: "flex-end" }}>
              <button
                onClick={() => setShowPlanModal(false)}
                style={{
                  padding: "10px 30px",
                  backgroundColor: "#000",
                  color: "#fff",
                  border: "none",
                  borderRadius: "12px",
                  fontWeight: "900",
                  textTransform: "uppercase",
                  fontSize: "12px",
                  cursor: "pointer"
                }}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Project / Company Details Header (collapsible on phones) */}
      <div className="mb-3 rounded-lg border border-gray-300 dark:border-[#1E305C] bg-white dark:bg-[#111C38] p-2.5 sm:p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="m-0 truncate text-sm sm:text-base font-bold text-gray-900 dark:text-white">
              {projectInfo.projectName}
            </h2>
            <p className="truncate text-[11px] text-gray-500 dark:text-slate-400 md:hidden">
              {projectInfo.location} · {projectInfo.drawingNo} · {projectInfo.date}
            </p>
          </div>
          <div className="no-print flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setInfoDraft(projectInfo);
                setEditingInfo((v) => !v);
                setInfoExpanded(true);
              }}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-[#162344]"
            >
              <Edit2 size={12} />
              <span>{editingInfo ? "Cancel" : "Edit"}</span>
            </button>
            <button
              type="button"
              onClick={() => setInfoExpanded((v) => !v)}
              className="md:hidden inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-[#162344]"
            >
              {infoExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              <span>{infoExpanded ? "Hide" : "Details"}</span>
            </button>
          </div>
        </div>
        {editingInfo ? (
          <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
            {[
              ["projectName", "Project / Company"],
              ["location", "Location"],
              ["drawingNo", "Drawing No"],
              ["date", "Date"],
              ["scale", "Scale"],
              ["takenBy", "Taken by"],
              ["checkedBy", "Checked by"],
            ].map(([key, label]) => (
              <label key={key} className="flex flex-col gap-0.5">
                <span className="text-gray-500 dark:text-slate-400 font-medium">{label}</span>
                <input
                  type="text"
                  value={infoDraft[key] || ""}
                  onChange={(e) => setInfoDraft((prev) => ({ ...prev, [key]: e.target.value }))}
                  className="rounded border border-gray-300 dark:border-[#1E305C] bg-white dark:bg-[#0D1730] px-2 py-1 text-xs text-gray-900 dark:text-white"
                />
              </label>
            ))}
            <div className="sm:col-span-3 flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingInfo(false)}
                className="rounded px-2.5 py-1 text-xs text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-[#162344]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveProjectInfo}
                className="rounded bg-blue-600 hover:bg-blue-700 px-3 py-1 text-xs font-semibold text-white"
              >
                Save Details
              </button>
            </div>
          </div>
        ) : (
        <div className={`${infoExpanded ? "grid" : "hidden md:grid"} mt-2 grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1 text-[11px] text-gray-700 dark:text-slate-300`}>
          <div><strong>Location:</strong> {projectInfo.location}</div>
          <div><strong>Drawing No:</strong> {projectInfo.drawingNo}</div>
          <div><strong>Date:</strong> {projectInfo.date}</div>
          <div><strong>Scale:</strong> {projectInfo.scale}</div>
          <div><strong>Taken by:</strong> {projectInfo.takenBy || "—"}</div>
          <div><strong>Checked by:</strong> {projectInfo.checkedBy || "—"}</div>
        </div>
        )}
      </div>

      {editorSubTab === "sheet" ? (
        <UniversalSheet items={takeoffItems} projectInfo={projectInfo} onUpdateItem={handleInlineItemUpdate} />
      ) : editorSubTab === "boq" ? (
        <UniversalBOQ items={takeoffItems} projectInfo={projectInfo} onUpdateItem={handleInlineItemUpdate} />
      ) : (
      <>
      {/* View Mode Switcher (mobile only; desktop always shows Spreadsheet Table) */}
      <div className="no-print mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-gray-100 px-2.5 py-1.5 dark:bg-[#111C38] dark:border dark:border-[#1E305C]">
        <div className="flex items-center gap-1.5 md:hidden">
          <button
            type="button"
            onClick={() => setViewMode(viewMode === "cards" ? "table" : "cards")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              viewMode === "cards" || viewMode === "auto"
                ? "bg-blue-600 text-white shadow-sm"
                : "bg-white text-gray-700 hover:bg-gray-200 dark:bg-[#162344] dark:text-slate-200"
            }`}
          >
            <Grid size={14} />
            <span>Card View {viewMode === "auto" && "(Mobile)"}</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode("table")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              viewMode === "table"
                ? "bg-amber-500 text-slate-950 shadow-sm"
                : "bg-white text-gray-700 hover:bg-gray-200 dark:bg-[#162344] dark:text-slate-200"
            }`}
          >
            <List size={14} />
            <span>Spreadsheet View</span>
          </button>
        </div>
        <div className="text-xs font-mono font-bold text-gray-800 dark:text-blue-400">
          Grand Total: {calculateGrandTotal().toLocaleString("en-KE", { style: "currency", currency: "KES" })}
        </div>
      </div>

      {/* MOBILE MEASUREMENT CARDS (C1 Requirement) */}
      <div className={`no-print md:hidden ${viewMode === "table" ? "hidden" : "block"} space-y-3 mb-6`}>
        {takeoffItems.map((item, itemIndex) => {
          if (item.isHeader) {
            return (
              <div
                key={item.id}
                className="rounded-xl border border-amber-500/20 bg-amber-500/10/80 p-3.5 dark:border-[#1E305C] dark:bg-[#162344]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-amber-500 px-2 py-0.5 text-xs font-bold text-white dark:bg-amber-500 dark:text-slate-950">
                      BILL {item.billNo}
                    </span>
                    <span className="text-xs font-bold uppercase tracking-wider text-blue-900 dark:text-slate-200">
                      {item.description || "Header Section"}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      className="rounded p-1 text-green-700 hover:bg-green-100 dark:text-green-400 dark:hover:bg-slate-800"
                      onClick={() => addItemBelow(itemIndex)}
                      title="Add Item Below"
                    >
                      <Plus size={16} />
                    </button>
                    <button
                      type="button"
                      className="rounded p-1 text-red-600 hover:bg-red-100 dark:text-red-400 dark:hover:bg-slate-800"
                      onClick={() => deleteItem(item.id)}
                      title="Delete Section"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              </div>
            );
          }

          const isExpanded = !!expandedCards[item.id];
          const dimensions = item.dimensions || [];

          return (
            <div
              key={item.id}
              className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-sm transition-all dark:border-[#1E305C] dark:bg-[#111C38]"
            >
              {/* Card Header */}
              <div className="flex items-center justify-between gap-2 border-b border-gray-100 pb-2 dark:border-[#1E305C]">
                <div className="flex items-center gap-1.5">
                  <span className="rounded bg-gray-100 px-2 py-0.5 text-[11px] font-bold text-gray-700 dark:bg-[#162344] dark:text-blue-400">
                    {item.billNo}.{item.itemNo}
                  </span>
                  <input
                    type="text"
                    value={item.itemNo}
                    onChange={(e) => updateItemNo(item.id, e.target.value)}
                    className="w-12 rounded border border-gray-200 px-1.5 py-0.5 text-center text-xs dark:border-[#1E305C] dark:bg-[#0D1730] dark:text-white"
                    placeholder="No"
                  />
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => addItemBelow(itemIndex)}
                    className="rounded p-1.5 text-gray-500 hover:bg-gray-100 dark:text-slate-400 dark:hover:bg-[#162344]"
                    title="Add item below"
                  >
                    <Plus size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => duplicateItem(item.id)}
                    className="rounded p-1.5 text-gray-500 hover:bg-gray-100 dark:text-slate-400 dark:hover:bg-[#162344]"
                    title="Duplicate item"
                  >
                    <Copy size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteItem(item.id)}
                    className="rounded p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                    title="Delete item"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              {/* Description */}
              <div className="mt-2">
                <EditableDescription
                  value={item.description}
                  onChange={(val) => updateItemDescription(item.id, val)}
                  placeholder="Item description..."
                />
              </div>

              {/* Measurement Summary Metrics */}
              <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-gray-50 p-2.5 dark:bg-[#0B132B]">
                <div>
                  <div className="text-[10px] uppercase font-bold text-gray-500 dark:text-slate-400">Quantity</div>
                  <div className="font-mono text-xs font-bold text-gray-900 dark:text-white">
                    {item.quantity != null ? item.quantity.toLocaleString("en-KE", { maximumFractionDigits: 2 }) : "0.00"}{" "}
                    <span className="text-[10px] font-normal text-gray-500">{item.unit || "m²"}</span>
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase font-bold text-gray-500 dark:text-slate-400">Rate (KES)</div>
                  <input
                    type="number"
                    value={item.rate || ""}
                    onChange={(e) => updateItemRate(item.id, e.target.value)}
                    placeholder="0.00"
                    className="w-full font-mono text-xs font-bold rounded border border-gray-300 px-1 py-0.5 dark:border-[#1E305C] dark:bg-[#0D1730] dark:text-white"
                  />
                </div>
                <div>
                  <div className="text-[10px] uppercase font-bold text-gray-500 dark:text-slate-400">Amount</div>
                  <div className="font-mono text-xs font-bold text-blue-600 dark:text-blue-400 truncate">
                    {item.amount != null ? item.amount.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "0.00"}
                  </div>
                </div>
              </div>

              {/* Expandable Dimensions Section */}
              <div className="mt-2.5">
                <button
                  type="button"
                  onClick={() => toggleCardExpanded(item.id)}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-100 dark:text-slate-300 dark:hover:bg-[#162344]"
                >
                  <span>
                    Dimensions ({dimensions.length} {dimensions.length === 1 ? "entry" : "entries"})
                  </span>
                  {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>

                {isExpanded && (
                  <div className="mt-2 space-y-2 border-t border-gray-100 pt-2 dark:border-[#1E305C]">
                    {dimensions.map((dim, dimIdx) => (
                      <div
                        key={dim.id || dimIdx}
                        className={`rounded-lg border p-2 text-xs ${
                          dim.deduction
                            ? "border-red-200 bg-red-50/50 dark:border-red-900/40 dark:bg-red-950/20"
                            : "border-gray-200 bg-white dark:border-[#1E305C] dark:bg-[#0D1730]"
                        }`}
                      >
                        <div className="grid grid-cols-4 gap-1.5">
                          <div>
                            <label className="text-[9px] text-gray-500 uppercase">Timesing</label>
                            <input
                              type="number"
                              value={dim.number || ""}
                              onChange={(e) => updateDimension(item.id, dim.id, "number", e.target.value)}
                              placeholder="1"
                              className="w-full font-mono text-xs rounded border border-gray-300 p-1 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-white"
                            />
                          </div>
                          <div>
                            <label className="text-[9px] text-gray-500 uppercase">Length</label>
                            <input
                              type="number"
                              value={dim.length || ""}
                              onChange={(e) => updateDimension(item.id, dim.id, "length", e.target.value)}
                              placeholder="0.00"
                              className="w-full font-mono text-xs rounded border border-gray-300 p-1 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-white"
                            />
                          </div>
                          <div>
                            <label className="text-[9px] text-gray-500 uppercase">Width</label>
                            <input
                              type="number"
                              value={dim.width || ""}
                              onChange={(e) => updateDimension(item.id, dim.id, "width", e.target.value)}
                              placeholder="0.00"
                              className="w-full font-mono text-xs rounded border border-gray-300 p-1 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-white"
                            />
                          </div>
                          <div>
                            <label className="text-[9px] text-gray-500 uppercase">Height</label>
                            <input
                              type="number"
                              value={dim.height || ""}
                              onChange={(e) => updateDimension(item.id, dim.id, "height", e.target.value)}
                              placeholder="0.00"
                              className="w-full font-mono text-xs rounded border border-gray-300 p-1 dark:border-[#1E305C] dark:bg-[#111C38] dark:text-white"
                            />
                          </div>
                        </div>
                        <div className="mt-1.5 flex items-center justify-between pt-1 border-t border-gray-100 dark:border-[#1E305C]/50">
                          <label className="flex items-center gap-1 text-[11px] text-gray-600 dark:text-slate-400">
                            <input
                              type="checkbox"
                              checked={dim.deduction || false}
                              onChange={(e) => updateDimension(item.id, dim.id, "deduction", e.target.checked)}
                              className="rounded border-gray-300 text-red-600 focus:ring-red-500"
                            />
                            Deduction (Less)
                          </label>
                          <button
                            type="button"
                            onClick={() => deleteDimension(item.id, dim.id)}
                            className="text-red-500 hover:text-red-700 text-[11px] flex items-center gap-0.5"
                          >
                            <Trash2 size={12} /> Remove
                          </button>
                        </div>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => addDimension(item.id)}
                      className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-gray-300 py-1.5 text-xs font-semibold text-gray-600 hover:border-gray-400 hover:bg-gray-50 dark:border-[#1E305C] dark:text-slate-300 dark:hover:bg-[#162344]"
                    >
                      <Plus size={14} /> Add Dimension Row
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* DESKTOP SPREADSHEET TABLE */}
      <div className={`${viewMode === "cards" ? "hidden md:block" : "block"} overflow-x-auto rounded-lg border border-gray-300 dark:border-[#1E305C]`}>
      <table className="takeoff-table">
        <thead>
          <tr>
            <th style={{ width: "40px" }}>Bill</th>
            <th style={{ width: "50px" }}>Item</th>
            <th style={{ width: "300px" }}>Description</th>
            <th style={{ width: "60px" }}>No.</th>
            <th style={{ width: "80px" }}>Length</th>
            <th style={{ width: "80px" }}>Width</th>
            <th style={{ width: "80px" }}>Height</th>
            <th style={{ width: "100px" }}>Quantity</th>
            <th style={{ width: "50px" }}>Unit</th>
            <th style={{ width: "100px" }}>Rate</th>
            <th style={{ width: "120px" }}>Amount</th>
            <th className="no-print" style={{ width: "70px" }}>
              Actions
            </th>
          </tr>
        </thead>
        <tbody>
          {takeoffItems.map((item, itemIndex) => {
            if (item.isHeader) {
              const prevBillNo = itemIndex > 0 ? takeoffItems[itemIndex - 1]?.billNo : null;
              return (
                <React.Fragment key={item.id}>
                  {/* Close previous class with its own subtotal before starting the next class */}
                  {prevBillNo && prevBillNo !== item.billNo && (
                    <tr className="subtotal-row">
                      <td
                        colSpan="10"
                        style={{ textAlign: "right", paddingRight: "20px" }}
                      >
                        Sub-total {prevBillNo}:
                      </td>
                      <td style={{ textAlign: "right" }}>
                        {calculateSubtotal(prevBillNo).toLocaleString("en-KE", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </td>
                      <td className="no-print"></td>
                    </tr>
                  )}
                  <tr className="header-row">
                    <td>{item.billNo}</td>
                    <td>
                      <input
                        type="text"
                        value={item.itemNo}
                        onChange={(e) => updateItemNo(item.id, e.target.value)}
                        style={{
                          textAlign: "center",
                          border: "none",
                          background: "transparent",
                          width: "100%",
                          color: "inherit",
                          fontWeight: "inherit"
                        }}
                      />
                    </td>
                    <td colSpan="9">
                      <EditableDescription
                        value={item.description}
                        onChange={(val) =>
                          updateItemDescription(item.id, val)
                        }
                        placeholder="Header Description..."
                      />
                    </td>
                    <td className="no-print">
                      <button
                        className="action-btn"
                        onClick={() => addItemBelow(itemIndex)}
                        title="Add Item Below"
                      >
                        <Plus size={14} color="green" />
                      </button>
                      <button
                        className="action-btn"
                        onClick={() => deleteItem(item.id)}
                        title="Delete Row"
                      >
                        <Trash2 size={14} color="red" />
                      </button>
                    </td>
                  </tr>
                </React.Fragment>
              );
            }

            // Ensure we at least show one row if there are no dimensions but there is a quantity
            const dimensionRows =
              item.dimensions && item.dimensions.length > 0
                ? item.dimensions
                : [{ id: `empty-${item.id}`, number: "", length: "", width: "", height: "" }];

            return (
              <React.Fragment key={item.id}>
                {dimensionRows.map((dim, dimIndex) => (
                  <tr
                    key={dim.id}
                    className={dimIndex > 0 ? "dimension-row" : ""}
                  >
                    {dimIndex === 0 && (
                      <>
                        <td rowSpan={dimensionRows.length}>{item.billNo}</td>
                        <td rowSpan={dimensionRows.length}>
                          <input
                            type="text"
                            value={item.itemNo}
                            onChange={(e) => updateItemNo(item.id, e.target.value)}
                            style={{
                              textAlign: "center",
                              border: "none",
                              background: "transparent",
                              width: "100%"
                            }}
                          />
                        </td>
                        <td rowSpan={dimensionRows.length}>
                          <EditableDescription
                            value={item.description}
                            onChange={(val) =>
                              updateItemDescription(item.id, val)
                            }
                            placeholder="Type for suggestions..."
                          />
                        </td>
                      </>
                    )}
                    <td>
                      <input
                        type="text"
                        value={dim.number}
                        onChange={(e) =>
                          updateDimension(
                            item.id,
                            dim.id,
                            "number",
                            e.target.value
                          )
                        }
                        style={{ textAlign: "center" }}
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        value={dim.length}
                        onChange={(e) =>
                          updateDimension(
                            item.id,
                            dim.id,
                            "length",
                            e.target.value
                          )
                        }
                        style={{ textAlign: "right" }}
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        value={dim.width}
                        onChange={(e) =>
                          updateDimension(
                            item.id,
                            dim.id,
                            "width",
                            e.target.value
                          )
                        }
                        style={{ textAlign: "right" }}
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        value={dim.height}
                        onChange={(e) =>
                          updateDimension(
                            item.id,
                            dim.id,
                            "height",
                            e.target.value
                          )
                        }
                        style={{ textAlign: "right" }}
                      />
                    </td>
                    {dimIndex === 0 && (
                      <>
                        <td rowSpan={dimensionRows.length}>
                          {item.quantity?.toLocaleString(undefined, {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </td>
                        <td rowSpan={dimensionRows.length}>{item.unit}</td>
                        <td rowSpan={dimensionRows.length} style={{ padding: 0 }}>
                          <input
                            type="number"
                            value={item.rate || ""}
                            onChange={(e) => updateRate(item.id, e.target.value)}
                            style={{
                              textAlign: "right",
                              width: "100%",
                              border: "none",
                              background: "transparent",
                              padding: "6px 8px"
                            }}
                            placeholder="0.00"
                          />
                        </td>
                        <td rowSpan={dimensionRows.length}>
                          {item.amount?.toLocaleString(undefined, {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </td>
                        <td
                          rowSpan={dimensionRows.length}
                          className="no-print"
                          style={{ verticalAlign: "top" }}
                        >
                          <div style={{ display: 'flex', flexDirection: 'column' }}>
                            <div style={{ display: 'flex' }}>
                              <button
                                className="action-btn"
                                onClick={() => addItemBelow(itemIndex)}
                                title="Add Item Below"
                              >
                                <Plus size={14} color="green" />
                              </button>
                              <button
                                className="action-btn"
                                onClick={() => deleteItem(item.id)}
                                title="Delete Item"
                              >
                                <Trash2 size={14} color="red" />
                              </button>
                            </div>
                          </div>
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </React.Fragment>
            );
          })}
          {/* Closing subtotal for the last class */}
          {takeoffItems.length > 0 && takeoffItems[takeoffItems.length - 1]?.billNo && (
            <tr className="subtotal-row">
              <td colSpan="10" style={{ textAlign: "right", paddingRight: "20px" }}>
                Sub-total {takeoffItems[takeoffItems.length - 1].billNo}:
              </td>
              <td style={{ textAlign: "right" }}>
                {calculateSubtotal(takeoffItems[takeoffItems.length - 1].billNo).toLocaleString("en-KE", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </td>
              <td className="no-print"></td>
            </tr>
          )}
          {/* Grand Total Row */}
          <tr className="subtotal-row" style={{ borderTop: "3px double #000" }}>
            <td colSpan="10" style={{ textAlign: "right", paddingRight: "20px", fontSize: "13px" }}>
              <strong>GRAND TOTAL:</strong>
            </td>
            <td style={{ textAlign: "right", fontSize: "13px" }}>
              {calculateGrandTotal().toLocaleString("en-KE", {
                style: "currency",
                currency: "KES",
                minimumFractionDigits: 2
              })}
            </td>
            <td className="no-print"></td>
          </tr>
        </tbody >
      </table >
      </div>
      </>
      )}
    </div >
  );
}
