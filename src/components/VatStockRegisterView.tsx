import React, { useState } from 'react';
import { Company, SalesRecord, PurchaseRecord, MonthlyStockRow } from '../types';
import { calculateDynamicMonthlyStock } from '../utils/vatAndStockCalculations';

const formatWholeLiters = (liters: number): string =>
  new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.round(liters) || 0);
import { 
  Download, 
  Lock, 
  Edit3, 
  Check, 
  X 
} from 'lucide-react';
import * as XLSX from 'xlsx';

interface VatStockRegisterViewProps {
  company: Company;
  sales: SalesRecord[];
  purchases: PurchaseRecord[];
  fiscalYear: string;
  onUpdateCompanyOpeningStock?: (msOpening: number, hsdOpening: number) => void;
}

export const VatStockRegisterView: React.FC<VatStockRegisterViewProps> = ({
  company,
  sales,
  purchases,
  fiscalYear,
  onUpdateCompanyOpeningStock,
}) => {
  // Dynamically calculate 12-month stock flows from real sales and purchases
  const stockRows: MonthlyStockRow[] = calculateDynamicMonthlyStock(company, sales, purchases);

  // Show only months that have sales, purchases, or returns (hide blank future/inactive months)
  const visibleStockRows: MonthlyStockRow[] = stockRows.filter(
    (r) =>
      r.petrol.purchase !== 0 ||
      r.petrol.sales !== 0 ||
      r.petrol.returns !== 0 ||
      r.diesel.purchase !== 0 ||
      r.diesel.sales !== 0 ||
      r.diesel.returns !== 0
  );

  const [isEditingOpening, setIsEditingOpening] = useState(false);
  const [editPetrolOpening, setEditPetrolOpening] = useState<number>(company.msOpeningStockL || 0);
  const [editDieselOpening, setEditDieselOpening] = useState<number>(company.hsdOpeningStockL || 0);

  const columnTotals = visibleStockRows.reduce(
    (acc, r) => ({
      petrol: {
        opening: acc.petrol.opening + (r.petrol.opening || 0),
        purchase: acc.petrol.purchase + (r.petrol.purchase || 0),
        sales: acc.petrol.sales + (r.petrol.sales || 0),
        returns: acc.petrol.returns + (r.petrol.returns || 0),
        shortage: acc.petrol.shortage + (r.petrol.shortage || 0),
        stock: acc.petrol.stock + (r.petrol.stock || 0),
      },
      diesel: {
        opening: acc.diesel.opening + (r.diesel.opening || 0),
        purchase: acc.diesel.purchase + (r.diesel.purchase || 0),
        sales: acc.diesel.sales + (r.diesel.sales || 0),
        returns: acc.diesel.returns + (r.diesel.returns || 0),
        shortage: acc.diesel.shortage + (r.diesel.shortage || 0),
        stock: acc.diesel.stock + (r.diesel.stock || 0),
      },
    }),
    {
      petrol: { opening: 0, purchase: 0, sales: 0, returns: 0, shortage: 0, stock: 0 },
      diesel: { opening: 0, purchase: 0, sales: 0, returns: 0, shortage: 0, stock: 0 },
    }
  );

  const handleExportExcel = () => {
    const rowsToExport = visibleStockRows.length > 0 ? visibleStockRows : stockRows;
    const formattedData = rowsToExport.map((r) => ({
      Month: r.month,
      'Petrol Opening': Math.round(r.petrol.opening) || 0,
      'Petrol Purchase': Math.round(r.petrol.purchase) || 0,
      'Petrol Sales': Math.round(r.petrol.sales) || 0,
      'Petrol Return': Math.round(r.petrol.returns) || 0,
      'Petrol Shortage': Math.round(r.petrol.shortage) || 0,
      'Petrol Closing Stock': Math.round(r.petrol.stock) || 0,
      'Diesel Opening': Math.round(r.diesel.opening) || 0,
      'Diesel Purchase': Math.round(r.diesel.purchase) || 0,
      'Diesel Sales': Math.round(r.diesel.sales) || 0,
      'Diesel Return': Math.round(r.diesel.returns) || 0,
      'Diesel Shortage': Math.round(r.diesel.shortage) || 0,
      'Diesel Closing Stock': Math.round(r.diesel.stock) || 0,
    }));

    if (visibleStockRows.length > 0) {
      formattedData.push({
        Month: 'Total',
        'Petrol Opening': Math.round(columnTotals.petrol.opening) || 0,
        'Petrol Purchase': Math.round(columnTotals.petrol.purchase) || 0,
        'Petrol Sales': Math.round(columnTotals.petrol.sales) || 0,
        'Petrol Return': Math.round(columnTotals.petrol.returns) || 0,
        'Petrol Shortage': Math.round(columnTotals.petrol.shortage) || 0,
        'Petrol Closing Stock': Math.round(columnTotals.petrol.stock) || 0,
        'Diesel Opening': Math.round(columnTotals.diesel.opening) || 0,
        'Diesel Purchase': Math.round(columnTotals.diesel.purchase) || 0,
        'Diesel Sales': Math.round(columnTotals.diesel.sales) || 0,
        'Diesel Return': Math.round(columnTotals.diesel.returns) || 0,
        'Diesel Shortage': Math.round(columnTotals.diesel.shortage) || 0,
        'Diesel Closing Stock': Math.round(columnTotals.diesel.stock) || 0,
      });
    }

    const ws = XLSX.utils.json_to_sheet(formattedData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'VAT Stock Register');
    XLSX.writeFile(
      wb,
      `VAT_Stock_Register_${(company.name || 'Station').replace(/[^a-zA-Z0-9]/g, '_')}_${fiscalYear.replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`
    );
  };

  const handleSaveOpening = () => {
    if (onUpdateCompanyOpeningStock) {
      onUpdateCompanyOpeningStock(editPetrolOpening, editDieselOpening);
    }
    setIsEditingOpening(false);
  };

  return (
    <div className="space-y-4">
      {/* Title & Action Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
            VAT Stock Register
          </h2>
        </div>

        <button
          onClick={handleExportExcel}
          className="flex items-center gap-1.5 bg-[#059669] hover:bg-[#047857] text-white px-4 py-2 rounded-xl text-xs font-bold transition shadow-xs self-start sm:self-center"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export</span>
        </button>
      </div>

      {/* Opening Stock Inline Editor */}
      {isEditingOpening && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-4 flex-wrap">
            <span className="font-bold text-amber-900 dark:text-amber-200">
              Edit Opening Stock for Shrawan (Initial FY Baseline):
            </span>
            <div className="flex items-center gap-2">
              <label className="text-slate-600 dark:text-slate-300 font-medium">Petrol (L):</label>
              <input
                type="number"
                value={editPetrolOpening}
                onChange={(e) => setEditPetrolOpening(Number(e.target.value))}
                className="w-28 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1 font-mono font-bold text-slate-900 dark:text-white"
              />
            </div>
            <div className="flex items-center gap-2">
              <label className="text-slate-600 dark:text-slate-300 font-medium">Diesel (L):</label>
              <input
                type="number"
                value={editDieselOpening}
                onChange={(e) => setEditDieselOpening(Number(e.target.value))}
                className="w-28 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1 font-mono font-bold text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleSaveOpening}
              className="flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg font-bold"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Save & Recompute</span>
            </button>
            <button
              onClick={() => setIsEditingOpening(false)}
              className="flex items-center gap-1 bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-3 py-1.5 rounded-lg font-semibold"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancel</span>
            </button>
          </div>
        </div>
      )}

      {/* 12-Month Dual Fuel Flow Table from Screenshot 4 */}
      <div className="relative bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
        {company.name && (
          <div
            aria-hidden="true"
            className="pointer-events-none select-none absolute inset-x-0 top-24 bottom-10 z-0 flex items-center justify-center overflow-hidden px-6"
          >
            <span className="-rotate-12 text-center font-black uppercase tracking-[0.16em] text-3xl sm:text-4xl lg:text-5xl text-slate-900/[0.045] dark:text-white/[0.05] leading-tight">
              {company.name}
            </span>
          </div>
        )}
        <div className="relative z-10 overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              {/* Station Fiscal Year Header Band */}
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-800/70">
                <th
                  colSpan={13}
                  className="py-1.5 px-3 text-right text-[11px] font-semibold text-slate-500 dark:text-slate-400"
                >
                  {fiscalYear}
                </th>
              </tr>

              {/* Primary Dual Fuel Header Band */}
              <tr className="border-b border-slate-200 dark:border-slate-800">
                <th
                  rowSpan={2}
                  className="py-3 px-3 w-32 bg-slate-50/70 dark:bg-slate-900/60 text-[11px] font-bold text-slate-700 dark:text-slate-300 border-r border-slate-200 dark:border-slate-800"
                >
                  <div className="flex items-center gap-1">
                    <span>Month ({visibleStockRows.length})</span>
                  </div>
                </th>
                <th
                  colSpan={6}
                  className="relative overflow-visible py-2.5 px-3 text-center bg-[#f0fdf4] dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-300 font-bold border-r border-slate-200 dark:border-slate-800 text-xs uppercase tracking-wider"
                >
                  <span>Petrol (MS)</span>
                  {company.name && (
                    <span
                      title={company.name}
                      className="absolute right-0 top-1/2 translate-x-1/2 -translate-y-1/2 z-20 max-w-[260px] sm:max-w-[300px] truncate bg-gradient-to-r from-[#f0fdf4]/95 to-[#fffbeb]/95 dark:from-slate-900/90 dark:to-slate-900/90 px-2.5 py-0.5 rounded text-sm font-semibold text-slate-600/90 dark:text-slate-300/90 normal-case tracking-wide"
                    >
                      {company.name}
                    </span>
                  )}
                </th>
                <th
                  colSpan={6}
                  className="py-2.5 px-3 text-center bg-[#fffbeb] dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 font-bold text-xs uppercase tracking-wider"
                >
                  Diesel (HSD)
                </th>
              </tr>

              {/* Sub-Column Header Band */}
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                {/* Petrol Sub-Columns */}
                <th className="py-2.5 px-2.5 text-right bg-[#f0fdf4]/50 dark:bg-emerald-950/20">
                  <div className="flex items-center justify-end gap-1">
                    <span>Opening</span>
                    <button
                      onClick={() => setIsEditingOpening(true)}
                      title="Edit opening stock"
                      className="text-emerald-600 hover:text-emerald-800"
                    >
                      <Edit3 className="w-3 h-3" />
                    </button>
                  </div>
                </th>
                <th className="py-2.5 px-2.5 text-right bg-[#f0fdf4]/50 dark:bg-emerald-950/20">Purchase</th>
                <th className="py-2.5 px-2.5 text-right bg-[#f0fdf4]/50 dark:bg-emerald-950/20">Sales</th>
                <th className="py-2.5 px-2.5 text-right bg-[#f0fdf4]/50 dark:bg-emerald-950/20">Return</th>
                <th className="py-2.5 px-2.5 text-right bg-[#f0fdf4]/50 dark:bg-emerald-950/20">Shortage</th>
                <th className="py-2.5 px-2.5 text-right font-black text-emerald-900 dark:text-emerald-200 bg-emerald-100/70 dark:bg-emerald-950/50 border-r border-slate-200 dark:border-slate-800">
                  Stock
                </th>

                {/* Diesel Sub-Columns */}
                <th className="py-2.5 px-2.5 text-right bg-[#fffbeb]/50 dark:bg-amber-950/20">
                  <div className="flex items-center justify-end gap-1">
                    <span>Opening</span>
                    <button
                      onClick={() => setIsEditingOpening(true)}
                      title="Edit opening stock"
                      className="text-amber-600 hover:text-amber-800"
                    >
                      <Edit3 className="w-3 h-3" />
                    </button>
                  </div>
                </th>
                <th className="py-2.5 px-2.5 text-right bg-[#fffbeb]/50 dark:bg-amber-950/20">Purchase</th>
                <th className="py-2.5 px-2.5 text-right bg-[#fffbeb]/50 dark:bg-amber-950/20">Sales</th>
                <th className="py-2.5 px-2.5 text-right bg-[#fffbeb]/50 dark:bg-amber-950/20">Return</th>
                <th className="py-2.5 px-2.5 text-right bg-[#fffbeb]/50 dark:bg-amber-950/20">Shortage</th>
                <th className="py-2.5 px-2.5 text-right font-black text-amber-900 dark:text-amber-200 bg-amber-100/70 dark:bg-amber-950/50">
                  Stock
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {visibleStockRows.length === 0 ? (
                <tr>
                  <td colSpan={13} className="py-10 px-4 text-center text-xs text-slate-500 dark:text-slate-400">
                    No monthly sales or purchase entries yet. Periods will appear automatically once sales or purchase data is entered or imported.
                  </td>
                </tr>
              ) : (
                visibleStockRows.map((row, idx) => {
                  const isCurrentRow = idx === visibleStockRows.length - 1;
                  const currentRowTb = isCurrentRow
                    ? 'border-t-2 border-b-2 border-t-slate-700 border-b-slate-700 dark:border-t-slate-300 dark:border-b-slate-300'
                    : '';
                  return (
                <tr
                  key={row.month}
                  className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition group ${
                    isCurrentRow ? 'bg-slate-50/60 dark:bg-slate-800/25' : ''
                  }`}
                >
                  <td
                    className={`py-2.5 px-3 font-semibold text-slate-900 dark:text-white border-r border-slate-200 dark:border-slate-800 ${currentRowTb} ${
                      isCurrentRow ? 'border-l-2 border-l-slate-700 dark:border-l-slate-300' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span>{row.month}</span>
                      {row.isLocked && <Lock className="w-3 h-3 text-slate-300 dark:text-slate-600" />}
                    </div>
                  </td>

                  {/* Petrol Values */}
                  <td className={`py-2.5 px-2.5 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums ${currentRowTb}`}>
                    {row.petrol.opening ? formatWholeLiters(row.petrol.opening) : '-'}
                  </td>
                  <td className={`py-2.5 px-2.5 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums ${currentRowTb}`}>
                    {row.petrol.purchase ? formatWholeLiters(row.petrol.purchase) : '-'}
                  </td>
                  <td className={`py-2.5 px-2.5 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums ${currentRowTb}`}>
                    {row.petrol.sales ? formatWholeLiters(row.petrol.sales) : '-'}
                  </td>
                  <td className={`py-2.5 px-2.5 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums ${currentRowTb}`}>
                    {row.petrol.returns ? formatWholeLiters(row.petrol.returns) : '-'}
                  </td>
                  <td className={`py-2.5 px-2.5 text-right font-mono text-slate-500 tabular-nums ${currentRowTb}`}>
                    {row.petrol.shortage ? formatWholeLiters(row.petrol.shortage) : '-'}
                  </td>
                  <td
                    className={`py-2.5 px-2.5 text-right font-mono font-black border-r border-slate-200 dark:border-slate-800 tabular-nums ${currentRowTb} ${
                      isCurrentRow
                        ? 'bg-emerald-100/80 dark:bg-emerald-900/45 text-emerald-950 dark:text-emerald-100'
                        : 'bg-emerald-50/70 dark:bg-emerald-950/25 text-slate-900 dark:text-white'
                    }`}
                  >
                    {row.petrol.stock ? formatWholeLiters(row.petrol.stock) : '-'}
                  </td>

                  {/* Diesel Values */}
                  <td className={`py-2.5 px-2.5 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums ${currentRowTb}`}>
                    {row.diesel.opening ? formatWholeLiters(row.diesel.opening) : '-'}
                  </td>
                  <td className={`py-2.5 px-2.5 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums ${currentRowTb}`}>
                    {row.diesel.purchase ? formatWholeLiters(row.diesel.purchase) : '-'}
                  </td>
                  <td className={`py-2.5 px-2.5 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums ${currentRowTb}`}>
                    {row.diesel.sales ? formatWholeLiters(row.diesel.sales) : '-'}
                  </td>
                  <td className={`py-2.5 px-2.5 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums ${currentRowTb}`}>
                    {row.diesel.returns ? formatWholeLiters(row.diesel.returns) : '-'}
                  </td>
                  <td className={`py-2.5 px-2.5 text-right font-mono text-slate-500 tabular-nums ${currentRowTb}`}>
                    {row.diesel.shortage ? formatWholeLiters(row.diesel.shortage) : '-'}
                  </td>
                  <td
                    className={`py-2.5 px-2.5 text-right font-mono font-black tabular-nums ${currentRowTb} ${
                      isCurrentRow
                        ? 'bg-amber-100/80 dark:bg-amber-900/45 text-amber-950 dark:text-amber-100 border-r-2 border-r-slate-700 dark:border-r-slate-300'
                        : 'bg-amber-50/70 dark:bg-amber-950/25 text-slate-900 dark:text-white'
                    }`}
                  >
                    {row.diesel.stock ? formatWholeLiters(row.diesel.stock) : '-'}
                  </td>
                </tr>
                  );
                })
              )}
            </tbody>
            {visibleStockRows.length > 0 && (
              <tfoot>
                <tr className="border-t border-slate-300 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800/80 font-bold text-slate-900 dark:text-white">
                  <td className="py-3 px-3 uppercase tracking-wider text-[11px] font-black border-r border-slate-200 dark:border-slate-700">
                    Total
                  </td>

                  {/* Petrol Totals */}
                  <td className="py-3 px-2.5 text-right font-mono tabular-nums">
                    {formatWholeLiters(columnTotals.petrol.opening)}
                  </td>
                  <td className="py-3 px-2.5 text-right font-mono tabular-nums">
                    {formatWholeLiters(columnTotals.petrol.purchase)}
                  </td>
                  <td className="py-3 px-2.5 text-right font-mono tabular-nums">
                    {formatWholeLiters(columnTotals.petrol.sales)}
                  </td>
                  <td className="py-3 px-2.5 text-right font-mono tabular-nums">
                    {formatWholeLiters(columnTotals.petrol.returns)}
                  </td>
                  <td className="py-3 px-2.5 text-right font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                    {formatWholeLiters(columnTotals.petrol.shortage)}
                  </td>
                  <td className="py-3 px-2.5 text-right font-mono font-black bg-[#f0fdf4] dark:bg-emerald-950/35 border-r border-slate-200 dark:border-slate-700 tabular-nums">
                    {formatWholeLiters(columnTotals.petrol.stock)}
                  </td>

                  {/* Diesel Totals */}
                  <td className="py-3 px-2.5 text-right font-mono tabular-nums">
                    {formatWholeLiters(columnTotals.diesel.opening)}
                  </td>
                  <td className="py-3 px-2.5 text-right font-mono tabular-nums">
                    {formatWholeLiters(columnTotals.diesel.purchase)}
                  </td>
                  <td className="py-3 px-2.5 text-right font-mono tabular-nums">
                    {formatWholeLiters(columnTotals.diesel.sales)}
                  </td>
                  <td className="py-3 px-2.5 text-right font-mono tabular-nums">
                    {formatWholeLiters(columnTotals.diesel.returns)}
                  </td>
                  <td className="py-3 px-2.5 text-right font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                    {formatWholeLiters(columnTotals.diesel.shortage)}
                  </td>
                  <td className="py-3 px-2.5 text-right font-mono font-black bg-[#fffbeb] dark:bg-amber-950/35 tabular-nums">
                    {formatWholeLiters(columnTotals.diesel.stock)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
};
