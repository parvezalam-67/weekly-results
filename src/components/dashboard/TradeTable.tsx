import { useMemo } from 'react';
import { TradeRecord } from '../../types';
import { cn } from '../../lib/utils';

interface TradeTableProps {
  trades: TradeRecord[];
  category?: string;
}

/**
 * Professional Trade Ledger Component.
 * Implements Grouped dates and Neon status indicators.
 */
export function TradeTable({ trades, category = 'FOREX' }: TradeTableProps) {
  const displayTrades = useMemo(() => trades.slice(0, 40), [trades]);
  const isGold = category === 'GOLD';
  const isIndices = category === 'INDICES';

  return (
    <div className="flex flex-col backdrop-blur-[5px] h-full bg-black/2 rounded-2xl overflow-hidden border border-white/10 shadow-2xl relative">
      <div className="flex-1 overflow-hidden relative z-10">
        <table className="w-full text-center border-collapse h-full table-fixed relative z-10">
          <thead>
            <tr className="bg-[#3B82F6]/90 backdrop-blur-md text-white uppercase text-[10px] font-black tracking-[0.2em] h-10 shadow-md">
              <th className="px-1 py-2 border-r border-white/10 w-[15%]">Date</th>
              <th className="px-1 py-2 border-r border-white/10 w-[20%]">Pair</th>
              <th className="px-1 py-2 border-r border-white/10 w-[15%]">Type</th>
              <th className="px-1 py-2 border-r border-white/10 w-[30%]">Entry</th>
              <th className="px-1 py-2 w-[20%] border-white/10">Net</th>
            </tr>
          </thead>
          <tbody className="text-white">
            {displayTrades.map((trade, idx) => {
              const isNewDate = idx === 0 || displayTrades[idx-1].date !== trade.date;
              
              let rowSpan = 1;
              if (isNewDate) {
                for (let i = idx + 1; i < displayTrades.length; i++) {
                  if (displayTrades[i].date === trade.date) rowSpan++;
                  else break;
                }
              }

              return (
                <tr 
                  key={`${trade.pair}-${trade.date}-${idx}`}
                  className={cn(
                    "hover:bg-white/5 border-white/5",
                    isNewDate ? "border-t" : "border-t-[1px]"
                  )}
                >
                  {isNewDate && (
                    <td 
                      rowSpan={rowSpan}
                      className="px-1 py-1 text-[11px] font-black border-r border-white/10 align-middle bg-white/5"
                    >
                      {trade.date}
                    </td>
                  )}
                  <td className="px-1 py-1 text-[11px] font-black border-r border-white/10 align-middle uppercase tracking-tight">
                    {trade.pair}
                  </td>
                  <td className={cn(
                    "px-1 py-1 text-[10px] font-black border-r border-white/10 align-middle",
                    trade.type.includes('BUY') ? 'text-blue-400' : 
                    trade.type.includes('SELL') ? 'text-orange-500' : 'text-white'
                  )}>
                    {trade.type}
                  </td>
                  <td className="px-1 py-1 text-[10px] font-black border-r border-white/10 text-white align-middle tracking-tighter">
                    {trade.entry}
                  </td>
                  <td className={cn(
                    "px-1 py-1 text-[13px] font-black text-center align-middle",
                    trade.net >= 0 
                      ? (isGold ? "text-[#FFD700]" : (isIndices ? "text-[#3B82F6]" : "text-[#00FF00]")) 
                      : "text-[#FF3131]"
                  )}>
                    {Math.abs(trade.net)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        
        {trades.length === 0 && (
          <div className="p-12 text-center opacity-40">
            <p className="font-black text-sm uppercase tracking-widest">Awaiting Live Feed...</p>
          </div>
        )}
      </div>
    </div>
  );
}
