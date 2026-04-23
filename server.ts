import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { JSDOM } from 'jsdom';

async function startServer() {
  const app = express();
  const PORT = 3000;

  // API Proxy Route for Google Sheets
  app.get('/api/fetch-sheet', async (req, res) => {
    const sheetId = (req.query.id as string || '').trim();
    const category = (req.query.category as string || 'FOREX').toUpperCase();
    
    if (!sheetId) {
      return res.status(400).json({ error: 'Spreadsheet ID is required' });
    }

    try {
      let url = sheetId;
      const isUrl = url.includes('docs.google.com/spreadsheets');
      
      if (!isUrl) {
         if (url.startsWith('2PACX')) {
           url = `https://docs.google.com/spreadsheets/d/e/${url}/pubhtml`;
         } else {
           url = `https://docs.google.com/spreadsheets/d/${url}/pubhtml`;
         }
      }

      if (url.includes('/edit')) {
        url = url.split('/edit')[0] + '/pubhtml';
      } else if (url.includes('/pub') && !url.includes('/pubhtml') && !url.includes('output=')) {
        url = url.split('/pub')[0] + '/pubhtml';
      }

      // Targeting specific tabs using GID from environment
      let rawGid = '';
      if (category === 'GOLD') rawGid = process.env.VITE_GID_GOLD || '';
      else if (category === 'INDICES') rawGid = process.env.VITE_GID_INDICES || '';
      else rawGid = process.env.VITE_GID_FOREX || '';

      // Robust extraction of the numeric GID part
      const targetGid = (rawGid.match(/\d+/) || [rawGid])[0].trim();

      if (targetGid && targetGid !== '') {
        url += (url.includes('?') ? '&' : '?') + `gid=${targetGid}`;
      }

      console.log(`[BACKEND] Fetching ${category} (GID Debug: raw="${rawGid}" target="${targetGid}") from: ${url}`);
      
      const fetchOptions = {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        }
      };

      const response = await fetch(url, fetchOptions);
      if (!response.ok) {
        throw new Error(`Google Sheet not reachable (HTTP ${response.status}). Current URL: ${url}. Ensure it is "Published to web" and tab is active.`);
      }

      const html = await response.text();
      
      // Private sheet or empty response detection
      if (!html || html.length < 500) {
         throw new Error(`Received an invalid response from Google (Size: ${html?.length}). Ensure you published the "Entire Document" as a "Web Page". URL: ${url}`);
      }

      if (html.includes('google-signin-frame') || html.includes('Sign in') || html.includes('Service Login') || html.includes('Unauthorized')) {
        throw new Error('This sheet is private. Use File -> Share -> "Publish to the web" and choose "Web Page" for the "Entire Document".');
      }

      const dom = new JSDOM(html);
      const doc = dom.window.document;
      const tables = Array.from(doc.querySelectorAll('table, .waffle, .grid-container table'));
      
      // Search for the data table
      let table = tables.find(t => {
        const text = (t.textContent || '').toUpperCase();
        return text.includes('BUY') || text.includes('SELL');
      }) || [...tables].sort((a, b) => (b.textContent?.length || 0) - (a.textContent?.length || 0))[0];

      if (!table) {
        // ULTIMATE FALLBACK: Try CSV if HTML has no tables
        console.log('[BACKEND] No HTML tables found or parsed, attempting CSV extraction...');
        const baseCsvUrl = url.split('?')[0].replace('/pubhtml', '/pub');
        const params = new URLSearchParams(url.split('?')[1] || '');
        params.set('output', 'csv');
        const csvUrl = `${baseCsvUrl}?${params.toString()}`;
        
        console.log(`[BACKEND] Trying CSV Fallback: ${csvUrl}`);
        const csvResp = await fetch(csvUrl, fetchOptions);
        
        if (csvResp.ok) {
          const csvText = await csvResp.text();
          const csvRows = csvText.split('\n').filter(r => r.trim()).map(r => r.split(','));
          const trades = csvRows.map(row => {
            if (row.length < 5) return null;
            const cols = row.map(c => c.replace(/"/g, '').trim());
            const [date, pair, type, entry, net] = cols;
            const loss = cols.length >= 6 ? cols[5] : '';
            
            let netVal = parseInt(net.replace(/[^0-9-]/g, ''), 10);
            const lossVal = parseInt(loss.replace(/[^0-9-]/g, ''), 10);

            if (isNaN(netVal) || netVal === 0) {
              if (!isNaN(lossVal) && lossVal !== 0) {
                netVal = -Math.abs(lossVal);
              } else {
                return null;
              }
            }

            if (!date || !pair) return null;
            return {
              date, pair, entry, net: netVal,
              type: type.toUpperCase().trim(),
            };
          }).filter(t => t !== null && t.pair.toUpperCase() !== 'PAIR' && t.pair.toUpperCase() !== 'TOTAL' && t.pair.length > 0);
          
          if (trades.length > 0) {
            console.log(`[BACKEND] Successfully extracted ${trades.length} trades via CSV fallback.`);
            return sendResult(req, res, trades);
          }
        }
        throw new Error(`Data found but could not be parsed for ${category}. 1. Ensure the sheet tab ${category} is not empty. 2. Ensure you selected "Entire Document" when publishing.`);
      }

      // Standard HTML Parsing
      const styleContent = Array.from(doc.querySelectorAll('style')).map(s => s.textContent).join(' ');
      const redClasses: string[] = [];
      const redRegex = /\.([a-z0-9]+)\s*\{[^}]*color:\s*(?:#f00|#ff0000|red|rgb\(255,0,0\)|#cc4125|#e06666|#cc0000|#990000|#ff4444)[^}]*\}/gi;
      let m; while ((m = redRegex.exec(styleContent)) !== null) redClasses.push(m[1]);

      const trades = Array.from(table.querySelectorAll('tr')).map(tr => {
        const tds = Array.from(tr.querySelectorAll('td'));
        if (tds.length < 5) return null; // Date, Pair, Type, Entry, Net... [Loss]
        
        const date = tds[0].textContent?.trim() || '';
        const pair = tds[1].textContent?.trim() || '';
        const typeStr = tds[2].textContent?.trim() || '';
        const entry = tds[3].textContent?.trim() || '';
        
        // Profits are in Col E (index 4), Losses are in Col F (index 5)
        const profitTd = tds[4];
        const lossTd = tds.length >= 6 ? tds[5] : null;
        
        const profitText = profitTd.textContent?.trim() || '';
        const lossText = lossTd?.textContent?.trim() || '';
        
        if (!date || !pair || (!profitText && !lossText)) return null;

        let v = 0;
        let isActuallyLoss = false;

        const pVal = parseInt(profitText.replace(/[^0-9-]/g, ''), 10);
        const lVal = lossText ? parseInt(lossText.replace(/[^0-9-]/g, ''), 10) : NaN;

        if (!isNaN(pVal) && pVal !== 0) {
          v = pVal;
        } else if (!isNaN(lVal) && lVal !== 0) {
          v = -Math.abs(lVal);
          isActuallyLoss = true;
        } else {
          return null; // Both empty or zero
        }

        // Legacy/Backup color detection logic for single-column layouts
        const s = (profitTd.getAttribute('style') || '').toLowerCase();
        const isRed = s.includes('color:#ff0000') || s.includes('color:red') || s.includes('color:#f00') || 
                      s.includes('rgb(255,0,0)') || s.includes('rgb(255, 0, 0)') ||
                      redClasses.some(c => profitTd.classList.contains(c));
        
        if (isRed && v > 0) v = -v;

        return { date, pair, entry, net: v, type: typeStr.toUpperCase().trim() };
      }).filter(t => t !== null && t.pair.toUpperCase() !== 'PAIR' && t.pair.toUpperCase() !== 'TOTAL' && t.pair !== 'Date');

      if (trades.length === 0) throw new Error('Data found but no valid trades parsed.');
      sendResult(req, res, trades);

    } catch (err: any) {
      console.error('[SERVER ERROR]:', err.message);
      res.status(500).json({ error: err.message });
    }
  });

  function sendResult(req: any, res: any, trades: any[]) {
    // Robust Sort
    trades.sort((a, b) => {
      const p = (s: string) => {
        const parts = s.replace(/,/g, '').split(/[-\s/]+/);
        if (parts.length < 2) return 0;
        const m: any = { 'JAN': 0, 'FEB': 1, 'MAR': 2, 'APR': 3, 'MAY': 4, 'JUN': 5, 'JUL': 6, 'AUG': 7, 'SEP': 8, 'OCT': 9, 'NOV': 10, 'DEC': 11 };
        const ms = parts[0].toUpperCase().substring(0, 3);
        return (m[ms] || 0) * 100 + (parseInt(parts[1], 10) || 0);
      };
      return p(a.date) - p(b.date);
    });

    const total = trades.reduce((s, t) => s + t.net, 0);
    const dateRange = trades.length > 0 ? `${trades[0].date} - ${trades[trades.length-1].date}` : 'N/A';
    res.json({ trades, totalPips: total, dateRange, trustpilotRating: 4.5, isMock: false, category: (req.query.category as string || 'FOREX').toUpperCase() });
  }

  // Vite
  console.log(`[STARTUP] Initializing server in ${process.env.NODE_ENV === 'production' ? 'PRODUCTION' : 'DEVELOPMENT'} mode...`);
  
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const dist = path.join(process.cwd(), 'dist');
    console.log(`[STARTUP] Serving static files from: ${dist}`);
    app.use(express.static(dist));
    app.get('*', (req, res) => {
      const indexPath = path.join(dist, 'index.html');
      res.sendFile(indexPath);
    });
  }

  // Bind to port 3000 for standard environments (Cloud Run/AI Studio)
  // Vercel handles the listening automatically for its serverless functions
  if (!process.env.VERCEL) {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Server running in ${process.env.NODE_ENV || 'development'} mode on http://0.0.0.0:${PORT}`);
    });
  }

  return app;
}

export const appPromise = startServer();
